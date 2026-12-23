// The web server for tests: Acme's config with a Cube nothing answers at, and servers on a free
// port that one call stops, with their agents.
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import type { Agent } from "@dipper/agent";
import type { Config } from "@dipper/core";
import { portOf } from "./http-harness.ts";
import { fixedChat } from "../src/chat-host.ts";
import { startServer, type ServerOptions } from "../src/server.ts";

/** Acme's client repo, fixtures/client. */
export const repoDir = fileURLToPath(new URL("../../../fixtures/client", import.meta.url));

/** The address of a Cube nothing answers at. */
const NO_CUBE_URL = "http://127.0.0.1:1/cubejs-api/v1";

/** Acme on this machine, with a Cube nothing answers at. `changes` replace or add settings. */
export function testConfig(changes: Partial<Config> = {}): Config & { readonly webUrl: string } {
  return {
    repoDir,
    cube: { apiUrl: NO_CUBE_URL, secret: "test" },
    webUrl: "http://127.0.0.1:0",
    ...changes,
  };
}

const servers: Server[] = [];
const agents: Agent[] = [];

export interface StartedServer {
  readonly server: Server;
  readonly port: number;
  /** The server's address, such as http://127.0.0.1:1234. */
  readonly origin: string;
}

/**
 * Starts the web server as it is hosted, not in development, unless `options` say otherwise. It
 * serves Acme's testConfig unless `config` is given. closeServers stops it and its agent.
 */
export async function startTestServer(
  { agent, ...options }: Partial<ServerOptions> & { readonly agent?: Agent | undefined } = {},
  config: Config = testConfig(),
): Promise<StartedServer> {
  if (agent !== undefined) {
    agents.push(agent);
  }
  const server = await startServer(config, { dev: false, chat: fixedChat(agent), ...options });
  servers.push(server);
  const port = portOf(server);
  return { server, port, origin: `http://127.0.0.1:${String(port)}` };
}

/** Stops every server startTestServer started, open connections and all, and closes its agent. */
export async function closeServers(): Promise<void> {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  await Promise.all(agents.splice(0).map(async (agent) => agent.close()));
}
