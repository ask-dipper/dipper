"""Using an MCP server from a saved function (concept/mcp-servers.md#in-a-function).

`dipper.mcp("helpdesk")` gives the `Server` below. Each call is an `mcp.read` command that Dipper
answers with the sign-in of whoever runs the function. Dipper refuses a tool that isn't set to
Always allow, and a call that fails raises CommandFailedError. A tool that can make changes is
called when function.apply runs the function, and answers like any other. In a dry run, as
function.run does, it isn't called, so its answer isn't there: reading one ends the run, and Dipper
lists the changes up to there.
"""

from collections.abc import Callable, Mapping

from pydantic import BaseModel, ConfigDict, JsonValue, TypeAdapter

from dipper_data_core.sandbox.outside import Held, ReplyNeededError, check_exact

type Ask = Callable[[str, Mapping[str, JsonValue]], JsonValue]


class _Reply(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)

    text: str
    data: JsonValue


_REPLY: TypeAdapter[Held | _Reply] = TypeAdapter(Held | _Reply)


class Answer:
    """What a tool answered. In a dry run a change has no answer, and reading one ends the run."""

    def __init__(self, reply: _Reply | None) -> None:
        """Hold the answer, or None for a change that a dry run didn't make."""
        self._reply = reply

    def _known(self) -> _Reply:
        if self._reply is None:
            raise ReplyNeededError
        return self._reply

    @property
    def text(self) -> str:
        """The answer in words."""
        return self._known().text

    def json(self) -> JsonValue:
        """The answer as data, or a ValueError when the tool answered only in words."""
        reply = self._known()
        if reply.data is None:
            msg = f"The tool answered in words, not JSON. Read .text: {reply.text[:200]}"
            raise ValueError(msg)
        return reply.data


class Server:
    """One MCP server, whose tools a function calls by name."""

    def __init__(self, server: str, ask: Ask) -> None:
        """Ask this server, with what runs a command."""
        self._server = server
        self._ask = ask

    def call(self, tool: str, arguments: Mapping[str, JsonValue] | None = None) -> Answer:
        """Call a tool with its arguments. A dry run doesn't call one that can make changes."""
        given = dict(arguments or {})
        check_exact(given)
        asked: dict[str, JsonValue] = {
            "server": self._server,
            "tool": tool,
            "arguments": given,
        }
        reply = _REPLY.validate_python(self._ask("mcp.read", asked))
        return Answer(None if isinstance(reply, Held) else reply)
