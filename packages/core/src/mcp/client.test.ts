// One call to an MCP server: how long it may take, and what is read of the answer.
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { HELPDESK, Helpdesk } from "../test/mcp.ts";
import { callTool, listTools } from "./client.ts";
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
const Sent = Type.Object({ method: Type.String() });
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

it("holds connecting and asking to one limit, even when the answer is a stream that stalls", async () => {
  const desk = new Helpdesk({ key: KEY });
  const fetch: typeof desk.fetch = async (url, init) => {
    const { method } = Value.Parse(Sent, JSON.parse(await new Request(url, init).text()));
    if (method === "tools/list") {
      return new Response(new ReadableStream(), {
        headers: { "content-type": "text/event-stream" },
      });
    }
    await new Promise((resolve) => setTimeout(resolve, method === "initialize" ? 150 : 0));
    return desk.fetch(url, init);
  };
  const started = performance.now();
  await listTools({ server, fetch, auth }, { timeoutMs: 200 }).catch(() => undefined);
  expect(performance.now() - started).toBeLessThan(320);
});

it("adds the data an answer holds beside its text, unless the text already is that data", async () => {
  const desk = new Helpdesk({ key: KEY });
  const connection = { server, fetch: desk.fetch, auth };
  const read = async () =>
    (await callTool(connection, { tool: "search_tickets", arguments: {} }, { timeoutMs: 5000 }))
      .text;
  desk.answer = { text: "Found 1.", structuredContent: { rows: [1] } };
  expect(await read()).toBe('Found 1.\n\n{"rows":[1]}');
  desk.answer = { text: '{ "rows": [1] }', structuredContent: { rows: [1] } };
  expect(await read()).toBe('{ "rows": [1] }');
});
