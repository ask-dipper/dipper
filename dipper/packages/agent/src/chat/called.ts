// What the chat remembers of a call until its result comes: the command it runs, the MCP server's
// tool it calls, and a code run's script, which the chat keeps beside the run's result
// (concept/sandbox.md).
import Type from "typebox";
import { Value } from "typebox/value";
import { CODE_RUN, inputOf, sourceOf, type Call } from "../content/command-names.ts";
import { McpToolUsed } from "../browser.ts";
import type { Called } from "../conversations/shown.ts";

const CodeInput = Type.Object({ code: Type.String() });

/** The call's command, and its script when it is a code run. */
export function calledOf(call: Call): Called {
  const tool = sourceOf(call);
  const input = inputOf(call);
  if (tool === "mcp.call" && Value.Check(McpToolUsed, input)) {
    return { tool, mcp: { server: input.server, tool: input.tool } };
  }
  return tool === CODE_RUN && Value.Check(CodeInput, input) ? { tool, code: input.code } : { tool };
}

/** What a step in the chat says ran. The script goes with its result. */
export const namesOf = ({ tool, mcp }: Called): Pick<Called, "tool" | "mcp"> =>
  mcp === undefined ? { tool } : { tool, mcp };
