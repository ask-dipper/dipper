// A tool of an MCP server as one person may use it now: what the workspace and they allow it, with
// whose sign-in, and what no call may send (concept/mcp-servers.md#what-may-run).
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { McpTool } from "../mcp/client.ts";
import { LENT_TO_FUNCTION, type McpServer, whereOf } from "../mcp/file.ts";
import { stricterOf, useFor, useIn } from "../mcp/policy.ts";
import { McpServerId, McpToolName, type McpToolView, type McpUses } from "../mcp/schema.ts";
import { hasContactMask } from "../privacy/mask.ts";
import { borrows, liveMcp, mcpServer, mcpSignerOf, mcpUsesOf } from "./mcp-access.ts";

export interface ServerTools {
  readonly server: McpServer;
  /** Whose sign-in the calls use. */
  readonly signer: string;
  /** Whether the caller is a routine, which only reads with a sign-in that isn't its own. */
  readonly borrowed: boolean;
  readonly limits: McpUses;
  readonly mine: McpUses;
  readonly tools: readonly McpTool[];
}

export async function toolsOf(context: Context, id: string): Promise<ServerTools> {
  const server = await mcpServer(context, id);
  const signer = await mcpSignerOf(context, server);
  const uses = await mcpUsesOf(context, server, signer);
  const caller = { person: signer, signal: context.signal };
  const from = { server, signer, borrowed: borrows(context, server) };
  return { ...from, ...uses, tools: await liveMcp(context).tools(server, caller) };
}

export function toolNamed({ server, tools }: ServerTools, name: string): McpTool {
  const tool = tools.find((each) => each.name === name);
  if (tool === undefined) {
    throw new CommandError("not_found", `${server.title} has no tool ${name}.`);
  }
  return tool;
}

export function toolView({ borrowed, limits, mine }: ServerTools, tool: McpTool): McpToolView {
  const { name, title, description, kind } = tool;
  const use = useFor(limits, mine, tool);
  return {
    name,
    ...(title === undefined ? {} : { title }),
    description,
    kind,
    limit: useIn(limits, tool),
    use: borrowed && kind !== "reads" ? stricterOf(use, "ask") : use,
  };
}

/**
 * The tools as they were just listed, with the server and the settings read again, since listing
 * can take a while and a limit holds at once.
 */
export async function toolsNow(context: Context, id: string): Promise<ServerTools> {
  const { server: before, tools, signer } = await toolsOf(context, id);
  const server = await mcpServer(context, id);
  if (whereOf(server) !== whereOf(before)) {
    throw new CommandError(
      "conflict",
      `${server.title} changed just now. Look for the tool again.`,
    );
  }
  if ((await mcpSignerOf(context, server)) !== signer) {
    throw new CommandError(
      "conflict",
      `Whose sign-in ${server.title} is read with changed just now.`,
    );
  }
  const from = { server, signer, borrowed: borrows(context, server) };
  return { ...from, tools, ...(await mcpUsesOf(context, server, signer)) };
}

/** A masked contact in the arguments would send the placeholder itself, such as to "[email]". */
export function refuseMasked(input: Readonly<Record<string, unknown>>): void {
  if (hasContactMask(JSON.stringify(input))) {
    throw new CommandError(
      "invalid_input",
      "The arguments hold a masked email address or phone number. Ask the person for the real one.",
    );
  }
}

/** Refuses a server the function's source doesn't name. */
export function checkNamed({ surface }: Context, id: string): void {
  if (surface.name === "sandbox" && surface.servers?.includes(id) !== true) {
    throw new CommandError(
      "forbidden",
      `Write the server's ID out in the function, as dipper.mcp("${id}"), so people see what it reaches.`,
    );
  }
}

/** One call of a tool by a saved function: mcp.read or mcp.change. */
export const FunctionToolCall = Type.Object(
  {
    server: McpServerId,
    tool: McpToolName,
    arguments: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  { additionalProperties: false },
);

interface FunctionTool {
  readonly server: McpServer;
  readonly signer: string;
  readonly tool: McpToolView;
}

/** The tool a saved function calls, as whoever runs it may use it now. */
export async function toolForFunction(
  context: Context,
  { server: id, tool: name, arguments: input = {} }: Static<typeof FunctionToolCall>,
): Promise<FunctionTool> {
  refuseMasked(input);
  // Its code can change without ending the loan, which was for what the routine did then.
  if (borrows(context, await mcpServer(context, id))) {
    throw new CommandError("forbidden", LENT_TO_FUNCTION);
  }
  const found = await toolsNow(context, id);
  const { server, signer } = found;
  return { server, signer, tool: toolView(found, toolNamed(found, name)) };
}
