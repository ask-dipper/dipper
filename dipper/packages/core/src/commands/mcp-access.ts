// What the mcp.* commands share: finding a server, the person's own settings, and which surfaces
// may sign in or save a key (concept/mcp-servers.md).
import type { Surface } from "../calls/caller.ts";
import type { Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { readMcpServers, serverNamed, type McpServer } from "../mcp/file.ts";
import { NO_CHOICES } from "../mcp/policy.ts";
import type { McpUses } from "../mcp/schema.ts";
import { needsWebServer } from "../kept.ts";
import type { McpServers } from "../mcp/service.ts";
import { mayUseServer } from "../mcp/users.ts";
import { lenderOf } from "../routines/workspace.ts";
import { credentialAllowsWrite } from "../surface.ts";
import { MANAGERS } from "./access-change.ts";

/** Setting servers up is for developers and admins, and never over Dipper's own MCP server. */
export const MCP_MANAGERS = { ...MANAGERS, mcp: false } as const;

/** The server, for someone who may use it. */
export async function mcpServer(context: Context, id: string): Promise<McpServer> {
  const server = serverNamed(await readMcpServers(context.repoDir), id);
  if (!mayUseServer(context.person, server)) {
    throw new CommandError(
      "forbidden",
      `Only some people here may use ${server.title}. A developer or an admin can add you with mcp.server.share.`,
    );
  }
  return server;
}

/**
 * Google asks for one client for people and another for agents, and a company that blocks agents
 * would otherwise block its people's sign-in to Dipper with them.
 */
export function refuseSignInClient({ mcp }: Context, clientId: string | null | undefined): void {
  if (typeof clientId === "string" && clientId === mcp?.signInClientId) {
    throw new CommandError(
      "invalid_input",
      "People sign in to Dipper with that client. Google wants another one for an AI agent: create it in the same project.",
    );
  }
}

/** Whether a server is reached the same way, so a secret or a sign-in for one is for the other. */
export const connectsAs = (
  server: Pick<McpServer, "url" | "signIn" | "clientId">,
  other: Pick<McpServer, "url" | "signIn" | "clientId">,
): boolean =>
  server.url === other.url && server.signIn === other.signIn && server.clientId === other.clientId;

/** Names the person in the stores. */
export const mcpPerson = (context: Context): string => context.person.email.toLowerCase();

/** Whether a routine of the workspace's reaches the server as some person, who lent it that. */
export const borrows = ({ person }: Context, { signIn }: Pick<McpServer, "signIn">): boolean =>
  person.routine !== undefined && signIn === "person";

/**
 * Whose sign-in a call uses. A routine the workspace owns has none: it reads with the one someone
 * lent it, and a call someone allowed goes out as them (concept/mcp-servers.md#a-lent-sign-in).
 * Undefined when nobody lent it one.
 */
export const mcpSigner = async (
  context: Context,
  server: McpServer,
): Promise<string | undefined> =>
  borrows(context, server)
    ? (context.approvedBy ?? (await lenderOf(context, server.id)))
    : mcpPerson(context);

export async function mcpSignerOf(context: Context, server: McpServer): Promise<string> {
  return required(
    await mcpSigner(context, server),
    `Nobody has lent this routine a sign-in to ${server.title}. Someone who looks after it can, in the routine's chat.`,
    "forbidden",
  );
}

/** Whether a function run from here may read through an MCP server, as mcp.call may. */
export const callsMcp = (surface: Surface): boolean =>
  surface.name === "chat" ||
  surface.name === "schedule" ||
  (surface.name === "cli" && credentialAllowsWrite(surface));

export function liveMcp(context: Context): McpServers {
  if (context.mcp === undefined) {
    throw needsWebServer(context, "Reaching an MCP server", "This web server reaches none.");
  }
  return context.mcp;
}

/**
 * Sign-ins and keys change only in the web app and the CLI, by the person themselves. A script's
 * token or a model can't add or drop one.
 */
export function mcpInPerson(context: Context): McpServers {
  const { surface } = context;
  if ((surface.name !== "web" && surface.name !== "cli") || !credentialAllowsWrite(surface)) {
    throw new CommandError("forbidden", "Do this in Dipper's web app, in Settings, or on its CLI.");
  }
  return liveMcp(context);
}

/** What the person set for themselves, by server. */
export async function mcpChoicesOf(
  { mcpChoices }: Context,
  person: string,
): Promise<ReadonlyMap<string, McpUses>> {
  return (await mcpChoices?.list(person)) ?? new Map<string, McpUses>();
}

/** What the workspace allows, and what the person who signs in chose for themselves. */
export async function mcpUsesOf(
  context: Context,
  server: McpServer,
  signer: string,
): Promise<{ readonly limits: McpUses; readonly mine: McpUses }> {
  const mine = (await mcpChoicesOf(context, signer)).get(server.id) ?? NO_CHOICES;
  return { limits: server.limits, mine };
}
