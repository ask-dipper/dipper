"""Reaching an outside API from a saved function (concept/connections.md).

`dipper.http("klaviyo")` gives the `Http` below. The run has no network and never holds the key:
each request is a `connection.request` call that Dipper answers. Dipper checks the address, adds the
key, and takes it out of what comes back. Requests look as they do in a custom pipe's code. One
that could change something in the tool waits until the function has ended, so it has no answer.
"""

import json
from collections.abc import Callable, Mapping, Sequence
from typing import Literal, cast

from pydantic import BaseModel, ConfigDict, JsonValue, TypeAdapter

type Plain = str | int | float | bool
type Params = Mapping[str, Plain | Sequence[Plain] | None]
type Headers = Mapping[str, str]
type Ask = Callable[[str, Mapping[str, JsonValue]], JsonValue]

# The first status that isn't a success.
BAD_STATUS = 400


class _Answer(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)

    status: int
    headers: dict[str, str]
    text: str


class _Held(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)

    held: Literal[True]


_REPLY: TypeAdapter[_Held | _Answer] = TypeAdapter(_Held | _Answer)


class Response:
    """What the API answered."""

    def __init__(self, answer: _Answer) -> None:
        """Hold the answer's status, headers, whose names are in lowercase, and text."""
        self.status = answer.status
        self.headers = answer.headers
        self.text = answer.text

    @property
    def ok(self) -> bool:
        """Whether the status is below 400."""
        return self.status < BAD_STATUS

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
        answer = self._send("GET", path, params=params, headers=headers)
        if answer is None:
            msg = "Dipper gave no answer to a GET."
            raise RuntimeError(msg)
        return answer

    def post(
        self,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None = None,
        headers: Headers | None = None,
    ) -> Response | None:
        """POST to a path. One saved as only reading answers now, and any other is a change."""
        return self._send("POST", path, json=json, params=params, headers=headers)

    def put(
        self,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None = None,
        headers: Headers | None = None,
    ) -> None:
        """PUT to a path, once the function has ended."""
        self._send("PUT", path, json=json, params=params, headers=headers)

    def patch(
        self,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None = None,
        headers: Headers | None = None,
    ) -> None:
        """PATCH a path, once the function has ended."""
        self._send("PATCH", path, json=json, params=params, headers=headers)

    def delete(
        self, path: str, *, params: Params | None = None, headers: Headers | None = None
    ) -> None:
        """DELETE a path, once the function has ended."""
        self._send("DELETE", path, params=params, headers=headers)

    def _send(
        self,
        method: str,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None,
        headers: Headers | None,
    ) -> Response | None:
        """Ask Dipper. A change is held, which gives None."""
        asked: dict[str, JsonValue] = {
            "connection": self._connection,
            "method": method,
            "path": path,
        }
        if json is not None:
            asked["json"] = json
        if params is not None:
            asked["params"] = _params(params)
        if headers is not None:
            asked["headers"] = dict(headers)
        reply = _REPLY.validate_python(self._ask("connection.request", asked))
        return None if isinstance(reply, _Held) else Response(reply)
