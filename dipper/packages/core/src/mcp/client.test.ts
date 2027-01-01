// One call to an MCP server: how long it may take, and what is read of the answer.
import { expect, it } from "bun:test";
import { HELPDESK, Helpdesk } from "../test/mcp.ts";
import { listTools } from "./client.ts";
import type { McpServer } from "./file.ts";
import { NEW_LIMITS } from "./policy.ts";

const server: McpServer = {
  id: "helpdesk",
  title: "Helpdesk",
  url: HELPDESK,
  signIn: "key",
  scopes: [],
  limits: NEW_LIMITS,
};
const KEY = "a-shared-key";
const auth = { token: async () => Promise.resolve(KEY) };

it("gives up on a server that stops answering once connected, or as the caller stops", async () => {
  const desk = new Helpdesk({ key: KEY });
  desk.stalls = true;
  const connection = { server, fetch: desk.fetch, auth };
  const failed = async (limits: Parameters<typeof listTools>[1]) =>
    listTools(connection, limits).then(
      () => false,
      () => true,
    );
  expect(await failed({ timeoutMs: 50 })).toBe(true);
  expect(await failed({ timeoutMs: 60_000, signal: AbortSignal.timeout(50) })).toBe(true);
});
