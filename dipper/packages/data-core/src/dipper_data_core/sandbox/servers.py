"""Reading through an MCP server from a saved function (concept/mcp-servers.md#in-a-function).

`dipper.mcp("helpdesk")` gives the `Server` below. Each call is an `mcp.read` command that Dipper
answers with the sign-in of whoever runs the function. Dipper refuses a tool that can make changes
or isn't set to Always allow, and a call that fails raises CommandFailedError.
"""

from collections.abc import Callable, Mapping

from pydantic import BaseModel, ConfigDict, JsonValue

type Ask = Callable[[str, Mapping[str, JsonValue]], JsonValue]


class _Reply(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)

    text: str
    data: JsonValue


class Answer:
    """What a tool answered."""

    def __init__(self, reply: _Reply) -> None:
        """Hold the answer's text, and its data when it has some."""
        self.text = reply.text
        self._data = reply.data

    def json(self) -> JsonValue:
        """The answer as data, or a ValueError when the tool answered only in words."""
        if self._data is None:
            msg = f"The tool answered in words, not JSON. Read .text: {self.text[:200]}"
            raise ValueError(msg)
        return self._data


class Server:
    """One MCP server, whose reading tools a function calls by name."""

    def __init__(self, server: str, ask: Ask) -> None:
        """Ask this server, with what runs a command."""
        self._server = server
        self._ask = ask

    def call(self, tool: str, arguments: Mapping[str, JsonValue] | None = None) -> Answer:
        """Call a tool that only reads, with its arguments."""
        asked: dict[str, JsonValue] = {
            "server": self._server,
            "tool": tool,
            "arguments": dict(arguments or {}),
        }
        return Answer(_Reply.model_validate(self._ask("mcp.read", asked)))
