// What the mcp.* commands share: finding a server, the person's own settings, and which surfaces
// may sign in or save a key (concept/mcp-servers.md).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readMcpServers, serverNamed, type McpServer } from "../mcp/file.ts";
import { NO_CHOICES } from "../mcp/policy.ts";
import type { McpUses } from "../mcp/schema.ts";
import type { McpServers } from "../mcp/service.ts";
import { MANAGERS } from "./access-change.ts";

/** Setting servers up is for developers and admins, and never over Dipper's own MCP server. */
export const MCP_MANAGERS = { ...MANAGERS, mcp: false } as const;

export async function mcpServer(context: Context, id: string): Promise<McpServer> {
  return serverNamed(await readMcpServers(context.repoDir), id);
}

/** Names the person in the stores. */
export const mcpPerson = (context: Context): string => context.person.email.toLowerCase();

export function liveMcp(context: Context): McpServers {
  if (context.mcp === undefined) {
    throw new CommandError("not_set_up", "Dipper reaches MCP servers only from its web server.");
  }
  return context.mcp;
}

/**
 * Sign-ins and keys change only in the web app, as the person who opened it. A script's token,
 * a model, or the command line can't add or drop one.
 */
export function mcpInWebApp(context: Context): McpServers {
  const { surface } = context;
  if (surface.name !== "web" || (surface.via !== "session" && surface.via !== "picker")) {
    throw new CommandError("forbidden", "Do this in Dipper's web app, in Settings.");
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
