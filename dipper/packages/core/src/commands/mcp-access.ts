// What the mcp.* commands share: finding a server, the person's own settings, and which surfaces
// may sign in or save a key (concept/mcp-servers.md).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readMcpServers, serverNamed, type McpServer } from "../mcp/file.ts";
import { NO_CHOICES } from "../mcp/policy.ts";
import type { McpUses } from "../mcp/schema.ts";
import { needsWebServer } from "../kept.ts";
import type { McpServers } from "../mcp/service.ts";
import { credentialAllowsWrite } from "../surface.ts";
import { MANAGERS } from "./access-change.ts";

/** Setting servers up is for developers and admins, and never over Dipper's own MCP server. */
export const MCP_MANAGERS = { ...MANAGERS, mcp: false } as const;

export async function mcpServer(context: Context, id: string): Promise<McpServer> {
  return serverNamed(await readMcpServers(context.repoDir), id);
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

export async function mcpChoicesOf(context: Context): Promise<ReadonlyMap<string, McpUses>> {
  return (await context.mcpChoices?.list(mcpPerson(context))) ?? new Map<string, McpUses>();
}

/** What the workspace allows, and what the person chose for themselves. */
export async function mcpUsesOf(
  context: Context,
  server: McpServer,
): Promise<{ readonly limits: McpUses; readonly mine: McpUses }> {
  const mine = (await mcpChoicesOf(context)).get(server.id) ?? NO_CHOICES;
  return { limits: server.limits, mine };
}
