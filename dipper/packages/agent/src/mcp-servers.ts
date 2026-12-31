// What the chat needs of the workspace's MCP servers (concept/mcp-servers.md): which there are, for
// the prompt, how a question names one, and whether a call to one asks first.
import {
  CommandError,
  escapeClosingTag,
  fieldsOf,
  hasContactMask,
  KNOWN_MCP_SERVERS,
  listed,
  mcpServersFor,
  mcpUseOf,
  readMcpServers,
  whereOf,
  withClientOf,
  type Context,
  type McpServer,
} from "@dipper/core";
import type { McpCallFirst, WritePreview } from "./runtime.ts";

/** The servers in mcp.yaml, or none while the file is broken, so chats go on without them. */
async function serversOf(as: Context, read = readMcpServers) {
  try {
    return await read(as.repoDir);
  } catch (error) {
    if (error instanceof CommandError) {
      return [];
    }
    throw error;
  }
}

/** The prompt's list, of the servers the person may use. Who is signed in changes too often to say here: mcp.list has it. */
export async function mcpServersSection(as: Context): Promise<string | undefined> {
  const servers = await serversOf(as, async (repoDir) => mcpServersFor(repoDir, as.person));
  if (servers.length === 0) {
    return undefined;
  }
  return [
    "Outside services the workspace added as MCP servers, by ID. Use one for live data or actions there that the brand’s own data can’t give.",
    ...servers.map(({ id, title }) => `- ${id}: ${escapeClosingTag(title, "mcp-servers")}`),
  ].join("\n");
}

const AS_WHOM = {
  person: ({ email, routine }: Context["person"]) =>
    routine === undefined
      ? `As ${email}, with your own sign-in.`
      : "As whoever allows it, with their own sign-in.",
  key: () => "With the workspace’s shared key.",
  none: () => "",
} as const;

const KINDS = {
  reads: "This tool only reads, as the server marks it.",
  changes: "This tool can make changes.",
} as const;

/** What the server marks the tool as, when that can be read. */
async function kindLine(as: Context, server: string, tool: unknown): Promise<string | undefined> {
  if (typeof tool !== "string") {
    return undefined;
  }
  try {
    return KINDS[(await mcpUseOf(as, { server, tool })).kind];
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/** The client Dipper gives a new server when the call names none, picked as the command does. */
async function sharedLine(
  as: Context,
  fields: ReadonlyMap<string, unknown>,
  url: unknown,
): Promise<string | undefined> {
  const signIn = fields.get("signIn") ?? "person";
  if (typeof url !== "string" || signIn !== "person" || fields.has("clientId")) {
    return undefined;
  }
  const first = withClientOf({ url, signIn }, await serversOf(as)).find(
    ({ clientId }) => clientId !== as.mcp?.signInClientId,
  );
  return first && `Client ID: ${first.clientId}, which ${first.title} uses too`;
}

async function addPreview(
  as: Context,
  fields: ReadonlyMap<string, unknown>,
): Promise<WritePreview> {
  const known = KNOWN_MCP_SERVERS.find((each) => each.id === fields.get("server"));
  const lines = [
    fields.has("url") ? undefined : known?.url,
    await sharedLine(as, fields, fields.get("url") ?? known?.url),
  ];
  return { title: known?.title, summary: lines.filter(Boolean).join("\n") || undefined };
}

/** Says a saved client secret is no use with the new client. */
async function newClientLine(
  as: Context,
  server: McpServer,
  clientId: unknown,
): Promise<string | undefined> {
  const same = clientId === undefined || clientId === server.clientId;
  return same || server.clientId === undefined || (await as.mcp?.secret(server)) === undefined
    ? undefined
    : "The client secret saved now is only for the old client ID.";
}

/** Says a removed server's client secret stays, when other servers use it. */
async function keptLine(as: Context, server: McpServer): Promise<string | undefined> {
  const users = withClientOf(server, await serversOf(as)).filter(
    ({ id, clientId }) => id !== server.id && clientId === server.clientId,
  );
  return users.length === 0 || (await as.mcp?.secret(server)) === undefined
    ? undefined
    : `Its client secret stays, for ${listed(users.map(({ title }) => title))}.`;
}

/** What a change to a server does with its client secret, when that isn't plain. */
async function changeLine(
  as: Context,
  name: string,
  { server, fields }: { server: McpServer; fields: ReadonlyMap<string, unknown> },
): Promise<string | undefined> {
  switch (name) {
    case "mcp.server.remove":
      return keptLine(as, server);
    case "mcp.server.edit":
      return newClientLine(as, server, fields.get("clientId"));
    default:
      return undefined;
  }
}

/** What a question about the server says beside the call's input. */
export async function mcpPreview(as: Context, name: string, input: unknown): Promise<WritePreview> {
  const fields = fieldsOf(input);
  const server = (await serversOf(as)).find((each) => each.id === fields.get("server"));
  if (server === undefined) {
    const known = KNOWN_MCP_SERVERS.find((each) => each.id === fields.get("server"));
    return name === "mcp.server.add"
      ? addPreview(as, fields)
      : { title: known?.title, summary: undefined };
  }
  if (name !== "mcp.call") {
    return { title: server.title, summary: await changeLine(as, name, { server, fields }) };
  }
  const lines = [
    AS_WHOM[server.signIn](as.person),
    `At ${new URL(server.url).host}.`,
    await kindLine(as, server.id, fields.get("tool")),
  ];
  return { title: server.title, summary: lines.filter(Boolean).join(" "), server: whereOf(server) };
}

/** Why there is no question, when the server's tools can't be read. None of it is the server's. */
const UNREAD: McpCallFirst = {
  block:
    "Dipper couldn't read that server's tools just now, so it didn't run the call or ask the person. Try again once. If it fails again, tell the person the service isn't answering.",
};

/**
 * What happens before this mcp.call. One that would be refused goes to the command unasked, which
 * says why.
 */
export async function mcpCallFirst(as: Context, input: unknown): Promise<McpCallFirst> {
  const fields = fieldsOf(input);
  const [server, tool] = [fields.get("server"), fields.get("tool")];
  const masked = hasContactMask(JSON.stringify(fields.get("arguments") ?? {}));
  if (typeof server !== "string" || typeof tool !== "string" || masked) {
    return "run";
  }
  try {
    return (await mcpUseOf(as, { server, tool })).use === "ask" ? "ask" : "run";
  } catch (error) {
    if (error instanceof CommandError) {
      return error.code === "upstream" ? UNREAD : "run";
    }
    throw error;
  }
}
