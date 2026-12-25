"""Reading an outside API from a saved function (concept/connections.md).

`dipper.http("klaviyo")` gives the `Http` below. The run has no network and never holds the key:
each request is a `connection.read` call that Dipper answers. Dipper checks the address, adds the
key, and takes it out of what comes back. Requests look as they do in a custom pipe's code.
"""

import json
from collections.abc import Callable, Mapping, Sequence
from typing import cast

from pydantic import BaseModel, ConfigDict, JsonValue

type Plain = str | int | float | bool
type Params = Mapping[str, Plain | Sequence[Plain] | None]
type Ask = Callable[[str, Mapping[str, JsonValue]], JsonValue]

# The first status that isn't a success.
BAD_STATUS = 400


class _Answer(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)

    status: int
    headers: dict[str, str]
    text: str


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
    """One connection, which only reads."""

    def __init__(self, connection: str, ask: Ask) -> None:
        """Ask through this connection, with what runs a command."""
        self._connection = connection
        self._ask = ask

    def get(
        self, path: str, *, params: Params | None = None, headers: Mapping[str, str] | None = None
    ) -> Response:
        """GET a path under the connection's address, or a next page's whole address."""
        return self._read({"method": "GET", "path": path}, params, headers)

    def post(
        self,
        path: str,
        *,
        json: JsonValue = None,
        params: Params | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> Response:
        """POST to a path that the connection was saved with as only reading."""
        asked: dict[str, JsonValue] = {"method": "POST", "path": path}
        if json is not None:
            asked["json"] = json
        return self._read(asked, params, headers)

    def _read(
        self,
        asked: dict[str, JsonValue],
        params: Params | None,
        headers: Mapping[str, str] | None,
    ) -> Response:
        asked["connection"] = self._connection
        if params is not None:
            asked["params"] = _params(params)
        if headers is not None:
            asked["headers"] = dict(headers)
        return Response(_Answer.model_validate(self._ask("connection.read", asked)))
