// Changes made through an MCP server's tools (concept/mcp-servers.md#in-a-function): mcp.change,
// which holds one a function asks for, sending it once function.apply has a yes, and the record of
// each, which is the one connections have (concept/connections.md#the-record).
import { randomUUID } from "node:crypto";
import { defineCommand, type Context } from "../command.ts";
import { Held, type ToolChange } from "../connections/schema.ts";
import { endKept, requestKept } from "../connections/make.ts";
import { recorded } from "../connections/words.ts";
import { CommandError } from "../errors.ts";
import type { McpAnswer } from "../mcp/client.ts";
import { type McpServer, whereOf } from "../mcp/file.ts";
import type { McpToolView } from "../mcp/schema.ts";
import { auditOf, type ChangeEnd } from "../usage/audit.ts";
import { liveMcp } from "./mcp-access.ts";
import {
  checkNamed,
  FunctionToolCall,
  toolForFunction,
  toolNamed,
  toolsNow,
  toolView,
} from "./mcp-tool-use.ts";

/** Refuses a tool that may not run, or that would ask where nobody is there to answer. */
function refuseUnheld({ surface }: Context, server: McpServer, tool: McpToolView): void {
  const { name, use } = tool;
  if (use === "never") {
    throw new CommandError("forbidden", `${name} on ${server.title} may never run.`);
  }
  const from = surface.name === "sandbox" ? surface.within : surface;
  if (use === "ask" && from?.name === "schedule") {
    throw new CommandError(
      "forbidden",
      `${name} on ${server.title} asks first, and nobody is there to answer in a routine. It has to be set to Always allow, by the workspace and by the routine's owner.`,
    );
  }
}

export const mcpChange = defineCommand({
  name: "mcp.change",
  description:
    "Asks for a change through a tool on one of the workspace's MCP servers, as .change does in a function. Nothing is sent: the change waits until the function has ended, and function.apply makes it after a person's yes. Only for a saved function's run.",
  example: { server: "helpdesk", tool: "reply_ticket", arguments: { text: "On its way." } },
  input: FunctionToolCall,
  output: Held,
  effects: "read",
  role: "viewer",
  mcp: false,
  agent: false,
  chatOnly: true,
  run: async (call, context) => {
    const { holdChange } = context;
    if (holdChange === undefined) {
      throw new CommandError(
        "forbidden",
        "Only a saved function asks for a change this way, and function.apply makes it. In chat, use mcp.call.",
      );
    }
    checkNamed(context, call.server);
    const { server, tool } = await toolForFunction(context, call);
    if (tool.kind === "reads") {
      throw new CommandError(
        "invalid_input",
        `${call.tool} on ${server.title} only reads, so a function calls it with .call.`,
      );
    }
    refuseUnheld(context, server, tool);
    holdChange({ ...call, arguments: call.arguments ?? {}, ...sentTo(server) });
    return { result: { held: true as const } };
  },
});

const sentTo = (server: McpServer): Pick<ToolChange, "where" | "host" | "own"> => ({
  where: whereOf(server),
  host: new URL(server.url).host,
  own: server.signIn === "person",
});

const endOf = ({ failed, text }: McpAnswer): ChangeEnd => ({
  state: failed ? "failed" : "done",
  status: null,
  answer: recorded(text),
});

/** What came of a call that threw: refused before it was sent, or sent and never answered. */
const endOfError = (error: unknown): ChangeEnd =>
  error instanceof CommandError && error.code !== "upstream"
    ? { state: "failed", status: null, answer: recorded(error.message) }
    : { state: "unknown", status: null, answer: null };

/** The server's tools now, when the change may still go out as it was allowed. */
async function stillAllowed(context: Context, { server: id, tool, where }: ToolChange) {
  const from = await toolsNow(context, id);
  const { server } = from;
  if (whereOf(server) !== where) {
    throw new CommandError("conflict", `${server.title} changed since this was allowed.`);
  }
  refuseUnheld(context, server, toolView(from, toolNamed(from, tool)));
  return from;
}

/** Makes a change someone said yes to, unless the server or its settings changed meanwhile. */
export async function sendToolChange(context: Context, change: ToolChange): Promise<ChangeEnd> {
  let from;
  try {
    from = await stillAllowed(context, change);
  } catch (error) {
    if (error instanceof CommandError) {
      return { state: "failed", status: null, answer: recorded(error.message) };
    }
    throw error;
  }
  try {
    const caller = { person: from.signer, signal: context.signal };
    const call = { tool: change.tool, arguments: change.arguments };
    return endOf(await liveMcp(context).call(from.server, caller, call));
  } catch (error) {
    return endOfError(error);
  }
}

interface ChatCall {
  readonly server: McpServer;
  readonly signer: string;
  readonly tool: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

/** Makes a change the chat or the CLI calls for itself, and writes it down before it is sent. */
export async function callRecorded(
  context: Context,
  { server, signer, ...call }: ChatCall,
): Promise<McpAnswer> {
  const store = auditOf(context);
  const { now, surface, signal } = context;
  const id = randomUUID();
  const change = { ...call, server: server.id, ...sentTo(server) };
  await store.addChange({
    id,
    at: now().toISOString(),
    person: signer,
    function: null,
    connection: server.id,
    service: "mcp",
    request: requestKept(change),
    surface: surface.name,
    partOf: context.auditOperation?.(),
  });
  const ended = async (end: ChangeEnd) =>
    store.endChange(id, now().toISOString(), endKept(change, end));
  try {
    const answer = await liveMcp(context).call(server, { person: signer, signal }, call);
    await ended(endOf(answer));
    return answer;
  } catch (error) {
    await ended(endOfError(error));
    throw error;
  }
}
