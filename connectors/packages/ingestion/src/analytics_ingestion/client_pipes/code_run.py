"""Run a pipe's Python function in a process of its own (ADR 0051).

``rows_of`` starts ``code_child`` with an empty environment and an empty
folder, tells it which function to call, and answers it over its standard
input and output. The child holds no key. Each request it asks for is sent
here, through the pipe's host-bound session with the pipe's sign-in, so the
code reaches only the pipe's hosts and a key leaves only inside a request to
one of them. Where the code names a setting as ``http.setting(<name>)``, the
value is filled in as the request is sent, and every response goes back with
the pipe's secrets replaced.

The child is killed when the caller stops reading, when it runs past
``Limits.seconds``, or when it asks for more than ``Limits.requests``. dlt
takes turns between a pipe's resources, so only the time spent waiting on
this function counts. The code never runs in this process.
"""

import base64
import io
import json
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Iterator, Mapping
from contextlib import suppress
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path
from typing import IO, cast

from dlt.sources.helpers.rest_client.utils import join_url
from requests import RequestException, Response, Session
from requests.auth import AuthBase

from analytics_ingestion.client_pipes import code_child
from analytics_ingestion.client_pipes.code_rules import ALLOWED_IMPORTS, CodeResource
from analytics_ingestion.client_pipes.pipe import Pipe
from analytics_ingestion.kit.redaction import redact, redact_bytes

CHILD = Path(code_child.__file__)
MAX_LINE_BYTES = 64 * 1024 * 1024
MAX_RESPONSE_BYTES = 20 * 1024 * 1024
CHUNK_BYTES = 64 * 1024
REQUEST_SECONDS = 60
OPTIONS = frozenset({"params", "headers", "json", "data"})


class CodeFailed(Exception):
    """The pipe's code stopped; the message has every secret replaced."""


@dataclass(frozen=True)
class Limits:
    """How long one function may run and how many requests it may make."""

    seconds: float = 600
    requests: int = 5000


class _Body:
    """Reads a response's body, decompressed, and stops once it is over the
    limit, so a large answer never fills the worker's memory."""

    content: bytes = b""

    def read(self, response: Response, **_: object) -> None:
        """A response hook: it runs inside the session's send, so a connection
        that drops partway through the body is retried."""
        found = bytearray()
        try:
            for chunk in response.iter_content(CHUNK_BYTES):
                found += chunk
                if len(found) > MAX_RESPONSE_BYTES:
                    raise Refused(f"The response is over {MAX_RESPONSE_BYTES} bytes")
        finally:
            response.close()
        self.content = bytes(found)

    def text(self, encoding: str | None) -> str:
        """The body decoded as requests does, which guesses a missing encoding."""
        read = Response()
        read.raw = io.BytesIO(self.content)
        read.encoding = encoding
        return read.text


@dataclass(frozen=True)
class Sender:
    """Sends the code's requests: the pipe, its secrets and its session."""

    pipe: Pipe
    secrets: Mapping[str, str] = field(repr=False)
    session: Session
    auth: AuthBase | None = field(default=None, repr=False)
    limits: Limits = Limits()

    @cached_property
    def _hidden(self) -> list[str]:
        return self.pipe.private_values(self.secrets)

    @property
    def base_url(self) -> str:
        client = cast(Mapping[str, object], self.pipe.settings["client"])
        return str(client["base_url"])

    @property
    def headers(self) -> Mapping[str, str]:
        client = cast(Mapping[str, object], self.pipe.settings["client"])
        return cast(Mapping[str, str], client.get("headers") or {})

    def filled(self, value: object) -> object:
        """``value`` with each ``{setting: <name>}`` replaced by its secret."""
        if isinstance(value, dict):
            found = cast(dict[str, object], value)
            if set(found) == {"setting"}:
                name = found["setting"]
                if not isinstance(name, str) or name not in self.pipe.code_settings:
                    raise Refused(
                        f"python.settings doesn't list {name}, so the code may "
                        "not name it"
                    )
                return self.secrets[name]
            return {key: self.filled(item) for key, item in found.items()}
        if isinstance(value, list):
            return [self.filled(item) for item in cast(list[object], value)]
        return value

    def send(self, asked: Mapping[str, object]) -> tuple[Response, _Body]:
        path, method = asked.get("path"), asked.get("method")
        if not isinstance(path, str) or not isinstance(method, str):
            raise Refused("A request needs a method and a path")
        if "://" in path and not path.startswith("https://"):
            raise Refused("A request's address must be https")
        options = {key: self.filled(asked[key]) for key in OPTIONS if key in asked}
        headers = cast(Mapping[str, str], options.pop("headers", None) or {})
        data = cast(Mapping[str, str] | str | None, options.get("data"))
        if "json" in options:
            data = json.dumps(options["json"])
            headers = {"Content-Type": "application/json", **headers}
        body = _Body()
        try:
            response = self.session.request(
                method,
                path if path.startswith("https://") else join_url(self.base_url, path),
                headers={**self.headers, **headers},
                auth=self.auth,
                timeout=REQUEST_SECONDS,
                params=cast(Mapping[str, str] | None, options.get("params")),
                data=data,
                stream=True,
                hooks={"response": body.read},
            )
        except RequestException as error:
            raise Refused(str(error)) from None
        return response, body

    def answer(self, asked: Mapping[str, object]) -> Mapping[str, object]:
        """What goes back to the code for one request it asked for."""
        try:
            response, body = self.send(asked)
        except Refused as error:
            return {"refused": self.clean(str(error))}
        found: dict[str, object] = {
            "status": response.status_code,
            "headers": {
                key: self.clean(value) for key, value in response.headers.items()
            },
        }
        if asked.get("binary") is True:
            found["base64"] = base64.b64encode(
                redact_bytes(body.content, self._hidden)
            ).decode()
        else:
            found["text"] = self.clean(body.text(response.encoding))
        return {"response": found}

    def clean(self, text: str) -> str:
        return redact(text, self._hidden)


class Refused(Exception):
    """A request that isn't sent; the code sees the reason."""


def _start(folder: str) -> subprocess.Popen[str]:
    return subprocess.Popen(
        [sys.executable, "-I", "-S", "-B", str(CHILD), *sorted(ALLOWED_IMPORTS)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        close_fds=True,
        env={},
        cwd=folder,
        text=True,
    )


def _read(reader: IO[str]) -> Mapping[str, object]:
    line = reader.readline(MAX_LINE_BYTES)
    if not line.endswith("\n"):
        raise CodeFailed(
            "The pipe's code stopped without finishing: it used too much "
            "memory, or wrote a row that was too large"
        )
    found = cast(object, json.loads(line))
    if not isinstance(found, dict):
        raise CodeFailed("The pipe's code wrote something that isn't a message")
    return cast(Mapping[str, object], found)


def _write(writer: IO[str], message: Mapping[str, object]) -> None:
    try:
        _ = writer.write(json.dumps(message) + "\n")
        writer.flush()
    except BrokenPipeError:
        raise CodeFailed("The pipe's code stopped before it was answered") from None


def _batches(
    child: subprocess.Popen[str], sender: Sender
) -> Iterator[list[dict[str, object]]]:
    reader, writer = cast(IO[str], child.stdout), cast(IO[str], child.stdin)
    requests = 0
    while True:
        message = _read(reader)
        if "rows" in message:
            yield cast(list[dict[str, object]], message["rows"])
        elif "request" in message:
            requests += 1
            if requests > sender.limits.requests:
                raise CodeFailed(
                    f"The pipe's code asked for more than {sender.limits.requests} "
                    "requests"
                )
            asked = cast(Mapping[str, object], message["request"])
            _write(writer, sender.answer(asked))
        elif "error" in message:
            raise CodeFailed(sender.clean(str(message["error"])))
        elif "done" in message:
            return


class _TimeLimit:
    """Kills the child once this process has waited on it for ``seconds``."""

    def __init__(self, child: subprocess.Popen[str], seconds: float) -> None:
        self._child = child
        self._left = seconds
        self.reached = False
        self.resume()

    def _stop(self) -> None:
        self.reached = True
        self._child.kill()

    def resume(self) -> None:
        self._since = time.monotonic()
        self._timer = threading.Timer(self._left, self._stop)
        self._timer.start()

    def pause(self) -> None:
        self._timer.cancel()
        self._left = max(0, self._left - (time.monotonic() - self._since))


def rows_of(
    resource: CodeResource, since: object, sender: Sender
) -> Iterator[list[dict[str, object]]]:
    """The rows ``resource``'s function yields, in batches, from its own
    process. ``since`` is the cursor's last value, or None."""
    with tempfile.TemporaryDirectory() as folder:
        child = _start(folder)
        limit = _TimeLimit(child, sender.limits.seconds)
        try:
            if _read(cast(IO[str], child.stdout)).get("ready") is not True:
                raise CodeFailed("Python pipe isolation is unavailable on this worker")
            _write(
                cast(IO[str], child.stdin),
                {
                    "code": sender.pipe.python,
                    "function": resource.function,
                    "since": since,
                },
            )
            for rows in _batches(child, sender):
                limit.pause()
                yield rows
                limit.resume()
        except CodeFailed:
            if limit.reached:
                raise CodeFailed(
                    "The pipe's code ran too long: one function may run for "
                    f"{sender.limits.seconds:g} seconds"
                ) from None
            raise
        finally:
            limit.pause()
            child.kill()
            _ = child.wait()
            for stream in (child.stdin, child.stdout):
                if stream is not None:
                    # A killed child leaves an unsent answer that closing sends.
                    with suppress(BrokenPipeError):
                        stream.close()
