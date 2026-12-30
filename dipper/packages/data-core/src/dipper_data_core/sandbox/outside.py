"""Reaching an outside API from a saved function (concept/connections.md).

`dipper.http("klaviyo")` gives the `Http` below. The run has no network and never holds the key:
each request is a `connection.request` call that Dipper answers. Dipper checks the address, adds the
key, and takes it out of what comes back. Requests look as they do in a custom pipe's code. One
that changes something in the tool is sent when function.apply runs the function, and answers like
any other. In a dry run, as function.run does, it isn't sent, so its reply isn't there: reading one
ends the run, and Dipper lists the changes up to there.
"""

import json
from collections.abc import Callable, Mapping, Sequence
from typing import Literal, Self, cast, override

from pydantic import BaseModel, ConfigDict, JsonValue, TypeAdapter

type Plain = str | int | float | bool
type Params = Mapping[str, Plain | Sequence[Plain] | None]
type Headers = Mapping[str, str]
type Ask = Callable[[str, Mapping[str, JsonValue]], JsonValue]

# The first status that isn't a success.
BAD_STATUS = 400

# Dipper reads a request's numbers as JavaScript does, which rounds a whole number past this one.
MOST_EXACT = 2**53 - 1


class ReplyNeededError(BaseException):
    """A dry run got to where the function needs the reply to a change it didn't send.

    Not an Exception, so a function that catches its API's errors doesn't take it for one.
    """


class _Answer(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)

    status: int
    headers: dict[str, str]
    text: str


class Held(BaseModel):
    """What Dipper answers in a dry run for a change it didn't send."""

    model_config = ConfigDict(extra="ignore", frozen=True)

    held: Literal[True]


_REPLY: TypeAdapter[Held | _Answer] = TypeAdapter(Held | _Answer)


class Response:
    """What the API answered. In a dry run a change has no answer, and reading one ends the run."""

    def __init__(self, answer: _Answer | None) -> None:
        """Hold the answer, or None for a change that a dry run didn't send."""
        self._answer = answer

    def _known(self) -> _Answer:
        if self._answer is None:
            raise ReplyNeededError
        return self._answer

    @override
    def __repr__(self) -> str:
        """Say how it went, without ending a dry run."""
        return "Not sent" if self._answer is None else f"Response {self._answer.status}"

    @property
    def status(self) -> int:
        """The status, such as 201."""
        return self._known().status

    @property
    def headers(self) -> dict[str, str]:
        """The headers, with their names in lowercase."""
        return self._known().headers

    @property
    def text(self) -> str:
        """What the API sent, as text."""
        return self._known().text

    @property
    def ok(self) -> bool:
        """Whether the status is below 400."""
        return self.status < BAD_STATUS

    def check(self) -> Self:
        """Stop on a refusal, and give this response back. A dry run takes a change as accepted."""
        if self._answer is not None and not self.ok:
            msg = f"The tool refused this with status {self.status}: {self.text}"
            raise RuntimeError(msg)
        return self

    def json(self) -> JsonValue:
        """The text parsed as JSON."""
        return cast("JsonValue", json.loads(self.text))


def _params(params: Params) -> dict[str, JsonValue]:
    """The parameters as JSON, without those that are None."""
    return {
        name: value if isinstance(value, str | int | float) else list(value)
        for name, value in params.items()
        if value is not None
    }


def check_exact(value: JsonValue) -> None:
    """Refuse a whole number Dipper would round on its way, such as a very long ID."""
    if isinstance(value, dict):
        for each in value.values():
            check_exact(each)
    elif isinstance(value, list):
        for each in value:
            check_exact(each)
    elif isinstance(value, int) and abs(value) > MOST_EXACT:
        msg = f"{value} is too long a number to send exactly. Send it as text: str(...)."
        raise ValueError(msg)


class Http:
    """One connection, which reads, and makes changes when it was saved for that."""

    def __init__(self, connection: str, ask: Ask) -> None:
        """Ask through this connection, with what runs a command."""
        self._connection = connection
        self._ask = ask

    def get(
        self, path: str, *, params: Params | None = None, headers: Headers | None = None
    ) -> Response:
        """GET a path under the connection's address, or a next page's whole address."""
        return self._send("GET", path, params=params, headers=headers)

    def post(
        self,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None = None,
        headers: Headers | None = None,
    ) -> Response:
        """POST to a path. It is a change, unless the path was saved as only reading."""
        return self._send("POST", path, json=json, params=params, headers=headers)

    def put(
        self,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None = None,
        headers: Headers | None = None,
    ) -> Response:
        """PUT to a path, which is a change."""
        return self._send("PUT", path, json=json, params=params, headers=headers)

    def patch(
        self,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None = None,
        headers: Headers | None = None,
    ) -> Response:
        """PATCH a path, which is a change."""
        return self._send("PATCH", path, json=json, params=params, headers=headers)

    def delete(
        self, path: str, *, params: Params | None = None, headers: Headers | None = None
    ) -> Response:
        """DELETE a path, which is a change."""
        return self._send("DELETE", path, params=params, headers=headers)

    def _send(
        self,
        method: str,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None,
        headers: Headers | None,
    ) -> Response:
        """Ask Dipper. In a dry run a change isn't sent, and its response has no answer."""
        asked: dict[str, JsonValue] = {
            "connection": self._connection,
            "method": method,
            "path": path,
        }
        if json is not None:
            check_exact(json)
            asked["json"] = json
        if params is not None:
            asked["params"] = _params(params)
            check_exact(asked["params"])
        if headers is not None:
            asked["headers"] = dict(headers)
        reply = _REPLY.validate_python(self._ask("connection.request", asked))
        return Response(None if isinstance(reply, Held) else reply)
