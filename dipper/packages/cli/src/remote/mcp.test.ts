// dipper mcp for a Dipper on another machine: an agent's stdio on one side, a real /mcp on the other.
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import type { IncomingMessage } from "node:http";
import { afterEach, expect, test } from "bun:test";
import { isRecord } from "@dipper/core";
import { mcpHandler } from "@dipper/mcp-server";
import { closeHosts, json, laptop, startHost } from "../../test/fake-host.ts";

afterEach(closeHosts);

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));

const VERSION = "2025-06-18";

/** A host whose /mcp acts as Sam, reading only, for one bearer credential. */
async function mcpHost() {
  const seen: IncomingMessage["headers"][] = [];
  const handle = mcpHandler(
    { repoDir, cube: { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" } },
    async ({ headers }) =>
      Promise.resolve(
        headers.authorization === "Bearer dipper_ci"
          ? { email: "sam@acme.com", scope: "read", via: "token" }
          : undefined,
      ),
    async () => Promise.resolve("<!doctype html>"),
    { challenge: "Bearer" },
  );
  const host = await startHost({
    "/mcp": ({ body, headers }, response) => {
      seen.push(headers);
      const { req } = response;
      void handle(Object.assign(req, { method: "POST", url: "/mcp", body }), response);
    },
  });
  return { ...host, seen };
}

const message = (id: number | undefined, method: string, params: object = {}) =>
  JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params });

async function talk(url: string, credential: string, lines: readonly string[]) {
  const { run } = await laptop({ DIPPER_HOST_URL: url, DIPPER_TOKEN: credential });
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = run(["mcp"], { streams: { input, output } });
  input.end(`${lines.join("\n")}\n`);
  const { code, out, err } = await done;
  const replies = Buffer.concat(chunks)
    .toString()
    .split("\n")
    .filter((line) => line !== "")
    .map((line): unknown => JSON.parse(line));
  return { code, out, err, replies };
}

const HELLO = [
  message(1, "initialize", {
    protocolVersion: VERSION,
    capabilities: {},
    clientInfo: { name: "agent", version: "1" },
  }),
  message(undefined, "notifications/initialized"),
];

test("carries an agent's messages to the host's /mcp and back", async () => {
  const host = await mcpHost();
  const { code, out, replies } = await talk(host.url, "dipper_ci", [
    ...HELLO,
    message(2, "tools/list"),
    message(3, "tools/call", {
      name: "run_read_command",
      arguments: { command: "calendar.get" },
    }),
  ]);
  expect(code).toBe(0);
  expect(out).toBe("");
  expect(replies[0]).toMatchObject({ id: 1, result: { protocolVersion: VERSION } });
  // The two calls run at once, so either may answer first.
  const answer = (id: number) =>
    replies.find((reply) => JSON.stringify(reply).includes(`"id":${String(id)}`));
  expect(JSON.stringify(answer(2))).toContain('"name":"run_read_command"');
  expect(JSON.stringify(answer(3))).toContain("weekStart");
  expect(host.seen.at(-1)).toMatchObject({
    "mcp-protocol-version": VERSION,
    "mcp-method": "tools/call",
    "mcp-name": "run_read_command",
    "x-dipper-client": "cli",
  });
});

test("answers each request itself when the host refuses the credential", async () => {
  const host = await mcpHost();
  const { replies, err } = await talk(host.url, "dipper_old", ["not json", ...HELLO]);
  expect(err).toContain("ignored a line on stdin");
  expect(replies).toHaveLength(1);
  expect(replies[0]).toMatchObject({ jsonrpc: "2.0", id: 1, error: { code: -32000 } });
  expect(JSON.stringify(replies)).toContain("has ended or can't be used here");
});

test("answers a request the host left without one, so the agent doesn't wait forever", async () => {
  const host = await startHost({
    "/mcp": ({ body }, response) => {
      const method = isRecord(body) ? body["method"] : undefined;
      if (method === "tools/list") {
        // As /mcp answers when it can't tell who is calling.
        json(response, { jsonrpc: "2.0", id: null, error: { code: -32603, message: "Try." } }, 500);
      } else if (method === "tools/call") {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end('data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n');
      } else {
        response.writeHead(200, { "content-type": "text/html" }).end("<p>Down for maintenance");
      }
    },
  });
  const { replies } = await talk(host.url, "dipper_ci", [
    message(1, "ping"),
    message(2, "tools/list"),
    message(3, "tools/call", { name: "discover" }),
  ]);
  const answer = (id: number) => replies.find((reply) => isRecord(reply) && reply["id"] === id);
  expect(answer(1)).toMatchObject({ error: { code: -32000 } });
  expect(answer(2)).toMatchObject({ error: { code: -32603, message: "Try." } });
  expect(answer(3)).toMatchObject({ error: { code: -32000 } });
  expect(replies).toHaveLength(4);
});

test("a host decides the profile, so --profile and --read-only are refused", async () => {
  const { run } = await laptop({ DIPPER_HOST_URL: "http://127.0.0.1:1", DIPPER_TOKEN: "t" });
  expect((await run(["mcp", "--profile", "analyst"])).err).toContain("what your sign-in allows");
});
