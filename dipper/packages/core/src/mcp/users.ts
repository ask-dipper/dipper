// Who may use an MCP server (concept/mcp-servers.md#who-may-use-one): everyone, until a developer or
// an admin names people and groups.
import type { Person } from "../access/access.ts";
import { isNamed } from "../access/named-users.ts";
import { mayRun } from "../calls/command.ts";
import { readMcpServers, type McpServer } from "./file.ts";

/** Whether the person may use the server. Whoever sets servers up may use them all. */
export const mayUseServer = (person: Person, { users }: Pick<McpServer, "users">): boolean =>
  users === undefined ||
  mayRun(person, { role: "developer", orAdmin: true }) ||
  isNamed(users, person);

/** The servers the person may use. */
export const mcpServersFor = async (repoDir: string, person: Person): Promise<McpServer[]> =>
  (await readMcpServers(repoDir)).filter((each) => mayUseServer(person, each));
