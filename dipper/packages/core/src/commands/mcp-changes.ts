// A call of an MCP server's tool that can change something, by a function or by the chat
// (concept/mcp-servers.md#in-a-function): what it sends, how it ends, and what the record connections
// have keeps of it (concept/connections.md#the-record).
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { makeRecorded } from "../connections/make.ts";
import type { WantedChange } from "../connections/wanted.ts";
import { recorded, toolWords } from "../connections/words.ts";
import { CommandError } from "../errors.ts";
import { parsedJson } from "../json.ts";
import type { McpAnswer } from "../mcp/client.ts";
import type { McpServer } from "../mcp/file.ts";
import type { McpCall } from "../mcp/service.ts";
import { maskFor } from "../surface.ts";
import { auditOf } from "../usage/audit.ts";
import { liveMcp } from "./mcp-access.ts";
import type { ServerTools } from "./mcp-tool-use.ts";

/** How much of what a tool said when it failed reaches whoever called it. */
const FAILURE_LENGTH = 2000;

export const ToolAnswer = Type.Object({
  text: Type.String(),
  data: Type.Unknown({ description: "The answer as data, or null when it is only words." }),
});
export type ToolAnswer = Static<typeof ToolAnswer>;

export const dataOf = ({ text, data = parsedJson(text) ?? null }: McpAnswer): ToolAnswer => ({
  text,
  data,
});

/** What a tool that answered that it failed said, as an error. */
export async function refusedBy(
  context: Context,
  { title }: McpServer,
  text: string,
): Promise<CommandError> {
  const seen = (await maskFor(context))(text);
  const start = seen.length <= FAILURE_LENGTH ? seen : `${seen.slice(0, FAILURE_LENGTH)}…`;
  return new CommandError("upstream", `${title} answered: ${start}`);
}

/** Which server and tool a change goes to, and whose sign-in it goes out with. */
interface Going extends Pick<ServerTools, "server" | "signer"> {
  readonly call: McpCall;
  readonly refusal?: CommandError | undefined;
}

export const toolChange = (
  context: Context,
  { server, signer, call, refusal }: Going,
): WantedChange<ToolAnswer> => ({
  ...{ tool: server.id, service: "mcp", words: toolWords(server.id, call) },
  ...{ keeps: server.signIn === "person" ? `${server.id} ${call.tool}` : undefined },
  ...{ sends: call.arguments, refusal },
  send: async (signal) => {
    const answer = await liveMcp(context).call(server, { person: signer, signal }, call);
    const state = answer.failed ? "failed" : "done";
    const end = { state, status: null, answer: recorded(answer.text) } as const;
    return answer.failed
      ? { end, refusal: await refusedBy(context, server, answer.text) }
      : { end, answer: dataOf(answer) };
  },
});

/** Makes a change the chat or the CLI calls for by itself, and writes it down before it is sent. */
export async function changeFromChat(
  context: Context,
  { server, signer, call }: Going,
): Promise<ToolAnswer> {
  const { now, surface, signal } = context;
  const partOf = context.auditOperation?.();
  const by = { person: signer, function: null, surface: surface.name, partOf };
  const recorder = { store: auditOf(context), by, now, signal };
  return makeRecorded(recorder, toolChange(context, { server, signer, call }));
}
