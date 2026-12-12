// The /mcp endpoint's own failures, which a host sees only as an internal error, reach the log at
// error, and the requests it refuses at warn.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixtureRepo } from "@dipper/core";
import { afterEach, describe, expect, it } from "bun:test";
import { eventually } from "../../../scripts/test/eventually.ts";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";
import { logLines, extraLogArguments, stopLogLines } from "../test/telemetry/log-harness.ts";

afterEach(async () => {
  stopLogLines();
  await closeServers();
});

describe("the MCP endpoint on a client whose access.yaml is broken", () => {
  it("logs the failure by the error's class, without its message", async () => {
    const repoDir = await fixtureRepo();
    await writeFile(join(repoDir, "access.yaml"), "people: [\n");
    const { port } = await startTestServer({}, testConfig({ repoDir }));
    const lines = logLines();
    const extra = extraLogArguments();
    const reply = await call(port, "/mcp?as=sam@acme.com", {
      headers: { host: `127.0.0.1:${String(port)}`, accept: "application/json, text/event-stream" },
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_apps" } },
    });
    expect(reply.status).toBe(500);
    // The line waits for the reply to close, which can come just after the reply is read.
    await eventually(() => {
      expect(lines.filter(({ event }) => event === "mcp_failed")).toHaveLength(1);
    });
    const failed = lines.filter(({ event }) => event === "mcp_failed");
    expect(failed.map(({ level, fields }) => [level, typeof fields["error"]])).toEqual([
      ["error", "string"],
    ]);
    expect(JSON.stringify(failed)).not.toContain("access.yaml");
    expect(extra).toEqual([]);
  });
});

describe("the MCP endpoint when sign-in can't read a token", () => {
  it("answers a JSON-RPC error, not Express's page, and logs it as mcp_failed", async () => {
    // A hosted server, so /mcp asks sign-in, whose token lookup fails as on a database blip.
    const signIn = fakeSignIn({
      mcpPersonOf: async () => Promise.reject(new Error("apikey lookup failed: ECONNRESET")),
    });
    const config = testConfig({ webUrl: "http://acme.dipper.example:0" });
    const { port } = await startTestServer({ signIn }, config);
    const lines = logLines();
    const reply = await call(port, "/mcp", {
      headers: {
        host: `acme.dipper.example:${String(port)}`,
        accept: "application/json, text/event-stream",
        authorization: "Bearer dipper_abc",
      },
      body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(reply.status).toBe(500);
    expect(reply.headers["content-type"]).toMatch(/^application\/json/u);
    expect(JSON.parse(reply.body)).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32603, message: "Dipper couldn't check who is calling. Try again." },
    });
    expect(reply.body).not.toContain("ECONNRESET");
    await eventually(() => {
      expect(lines.map(({ event, level }) => [event, level])).toContainEqual([
        "mcp_failed",
        "error",
      ]);
    });
    expect(lines.map(({ event }) => event)).not.toContain("request_crashed");
  });

  it("still answers a request made as nobody with the 401 that starts sign-in", async () => {
    const config = testConfig({ webUrl: "http://acme.dipper.example:0" });
    const { port } = await startTestServer({ signIn: fakeSignIn() }, config);
    const reply = await call(port, "/mcp", {
      headers: {
        host: `acme.dipper.example:${String(port)}`,
        accept: "application/json, text/event-stream",
      },
      body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(reply.status).toBe(401);
    expect(reply.headers["www-authenticate"]).toBe("Bearer");
  });
});

/** A request to /mcp, with headers changed or added. */
async function callMcp(port: number, headers: Record<string, string>, body: unknown) {
  return call(port, "/mcp?as=sam@acme.com", {
    headers: {
      host: `127.0.0.1:${String(port)}`,
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body,
  });
}

/** A tools/list request whose _meta names a protocol revision no server supports. */
const UNSUPPORTED_REVISION = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/list",
  params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" } },
};

describe("a request the MCP endpoint refuses", () => {
  it("is logged at warn, by the error's class, since the caller caused it", async () => {
    const { port } = await startTestServer();
    const lines = logLines();
    const refused = [
      await callMcp(port, { "content-type": "text/plain" }, "tools/list"),
      await callMcp(port, {}, UNSUPPORTED_REVISION),
    ];
    expect(refused.map(({ status }) => status)).toEqual([415, 400]);
    await eventually(() => {
      const failed = lines.filter(({ event }) => event === "mcp_failed");
      expect(failed.map(({ level, fields }) => [level, fields["error"]])).toEqual([
        ["warn", "Error"],
        ["warn", "Error"],
      ]);
    });
    expect(JSON.stringify(lines)).not.toContain("2099-01-01");
  });
});
