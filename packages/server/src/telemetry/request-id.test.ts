// The web server's request IDs, uptime checks, version, and crash lines. Nothing here reaches Cube.
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import express from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import { answerError } from "../errors.ts";
import { call, portOf } from "../../test/http-harness.ts";
import { closeServers, startTestServer } from "../../test/server-harness.ts";
import { reportedErrors, stopLogLines } from "../../test/telemetry/log-harness.ts";
import { requestId } from "./request-id.ts";

/** The lines the server logs to stderr from now on, kept out of the test's own output. */
function stderrLines(): string[] {
  const lines: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((line) => {
    lines.push(String(line));
    return true;
  });
  return lines;
}

/** A server whose only route crashes, with request IDs and the error handler around it. */
let crashing: Server;

beforeAll(async () => {
  const app = express();
  app.use(requestId);
  app.get("/crash/:id", () => {
    throw new Error("No orders for jo@shop.com");
  });
  app.use(answerError);
  crashing = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => {
      resolve(listening);
    });
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  stopLogLines();
  await closeServers();
});

afterAll(() => {
  crashing.close();
});

describe("the web server", () => {
  it("gives each request an ID of its own", async () => {
    const { port } = await startTestServer();
    const host = `127.0.0.1:${String(port)}`;
    const headers = { host, cookie: "dipper_as=sam@acme.com" };
    const first = await call(port, "/api/commands/app.list", { body: {}, headers });
    const second = await call(port, "/api/commands/app.list", { body: {}, headers });
    expect(first.status).toBe(200);
    expect(first.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.headers["x-request-id"]).not.toBe(first.headers["x-request-id"]);
  });

  it("answers uptime checks from any host, at the web app's address and under /mcp", async () => {
    const { port } = await startTestServer();
    const headers = { host: "uptime.example" };
    for (const path of ["/healthz", "/mcp/healthz"]) {
      expect(await call(port, path, { headers })).toMatchObject({ status: 200, body: "ok" });
    }
    expect((await call(port, "/api/session", { headers })).status).toBe(403);
  });

  it("tells anyone the Dipper release it runs, from the repo's VERSION file", async () => {
    const { port } = await startTestServer();
    const released = readFileSync(new URL("../../../../VERSION", import.meta.url), "utf8");
    const reply = await call(port, "/version", { headers: { host: "uptime.example" } });
    expect(reply).toMatchObject({ status: 200, body: released.trim() });
    expect(reply.headers["cache-control"]).toBe("no-store");
  });

  it("logs a crash by its class with the request's ID, and reports what was thrown", async () => {
    const errors = reportedErrors();
    const lines = stderrLines();
    const reply = await call(portOf(crashing), "/crash/42?channel=Wholesale");
    expect(reply.status).toBe(500);
    expect(reply.headers["content-type"]).toContain("application/json");
    expect(reply.body).not.toContain("jo@shop.com");
    expect(reply.body).not.toContain("No orders");
    expect(reply.body).not.toMatch(/:\d+:\d+\)/u);
    expect(JSON.parse(reply.body)).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(lines).toHaveLength(1);
    const line: unknown = JSON.parse(lines[0] ?? "");
    expect(line).toMatchObject({
      level: "error",
      event: "request_crashed",
      request_id: reply.headers["x-request-id"],
      error: "Error",
    });
    // The line names the error's class, never its message or the address asked for.
    for (const word of ["No orders", "jo@shop.com", "Wholesale", "/crash"]) {
      expect(lines[0]).not.toContain(word);
    }
    expect(errors).toEqual([new Error("No orders for jo@shop.com")]);
  });
});
