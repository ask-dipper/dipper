// Requests reach a real HTTP listener; the client stub stands in for static files or Vite.
import type { Server } from "node:http";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "bun:test";
import { call as callServer } from "../test/http-harness.ts";
import { closeServers, startTestServer } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";
import type { SignIn } from "./sign-in.ts";

await vi.mock("./client.ts", () => ({
  mountClient: async (app: Express, devServer?: Server) => {
    app.use((_request, response) => {
      response.json({ dev: devServer !== undefined });
    });
    return Promise.resolve();
  },
}));

async function call(
  port: number,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
) {
  const reply = await callServer(port, path, { body, headers });
  return { status: reply.status, text: reply.body, cookie: reply.headers["set-cookie"] };
}

function useBoundaryServer(dev: boolean) {
  const state = { port: 0 };
  const handler = vi.fn<SignIn["handler"]>(async (_request, response) => {
    response.end("sign-in reached");
    return Promise.resolve();
  });
  beforeAll(async () => {
    const started = await startTestServer({ dev, signIn: fakeSignIn({ handler }) });
    state.port = started.port;
  });
  afterAll(closeServers);
  return { state, handler };
}

describe.each([false, true])("web request boundary client (dev=%s)", (dev) => {
  const { state } = useBoundaryServer(dev);

  it("still reaches the static or development client for an allowed request", async () => {
    const reply = await call(state.port, "/");
    expect(reply.status).toBe(200);
    expect(reply.text).toBe(JSON.stringify({ dev }));
  });
});

describe("web request boundary", () => {
  const { state, handler } = useBoundaryServer(false);
  const port = () => state.port;

  it("allows the configured host, same-origin browser calls, and callers without Origin", async () => {
    const origin = `http://127.0.0.1:${String(port())}`;
    for (const headers of [{}, { origin }]) {
      const reply = await call(port(), "/api/session?as=sam@acme.com", headers);
      expect(reply.status).toBe(200);
      expect(reply.text).toContain("sam@acme.com");
    }
  });

  it.each(["evil.example", "127.0.0.1.evil.example", "127.0.0.1:1"])(
    "rejects Host %s before identity cookies or client middleware",
    async (host) => {
      for (const path of ["/api/session?as=sam@acme.com", "/?as=sam@acme.com"]) {
        const reply = await call(port(), path, { host });
        expect(reply.status).toBe(403);
        expect(reply.cookie).toBeUndefined();
        expect(reply.text).not.toContain("sam@acme.com");
      }
    },
  );

  it.each(["https://evil.example", "null", "http://127.0.0.1:1"])(
    "rejects Origin %s before parsing the body or running commands",
    async (origin) => {
      const reply = await call(
        port(),
        "/api/commands/app.list?as=sam@acme.com",
        { origin, "content-type": "application/json" },
        "{bad json",
      );
      expect(reply.status).toBe(403);
      expect(reply.cookie).toBeUndefined();
    },
  );

  it("protects sign-in before its handler reads the body", async () => {
    const path = "/api/auth/sign-in/magic-link";
    const calls = handler.mock.calls.length;
    for (const headers of [{ host: "evil.example" }, { origin: "https://evil.example" }]) {
      expect((await call(port(), path, headers, "not-json")).status).toBe(403);
    }
    expect(handler).toHaveBeenCalledTimes(calls);
    expect((await call(port(), path)).text).toBe("sign-in reached");
  });

  it("bounds JSON and chunked OAuth forms before passing them to sign-in", async () => {
    const calls = handler.mock.calls.length;
    const large = "x".repeat(1024 * 1024);
    const replies = [
      await call(port(), "/api/auth/sign-in/magic-link", {}, JSON.stringify({ email: large })),
      await call(
        port(),
        "/api/auth/oauth2/token",
        { "content-type": "application/x-www-form-urlencoded", "transfer-encoding": "chunked" },
        `code=${large}`,
      ),
    ];
    for (const reply of replies) {
      expect(reply.status).toBe(413);
      expect(reply.text).toContain("The request body is too large.");
      expect(reply.text).not.toContain("xxxxx");
    }
    expect(handler).toHaveBeenCalledTimes(calls);
  });

  it("rejects same-host Origin lookalikes and paths without treating them as origins", async () => {
    const origin = `http://127.0.0.1:${String(port())}`;
    for (const value of [`${origin}/`, `${origin}, ${origin}`, origin.replace("http:", "https:")]) {
      expect((await call(port(), "/api/session", { origin: value })).status).toBe(403);
    }
  });

  it("does not exempt routes merely starting with mcp", async () => {
    expect(
      (await call(port(), "/mcp-lookalike?as=sam@acme.com", { host: "evil.example" })).status,
    ).toBe(403);
  });

  it("does not trust forwarded host or origin claims", async () => {
    const reply = await call(port(), "/api/session", {
      host: "evil.example",
      "x-forwarded-host": `127.0.0.1:${String(port())}`,
      "x-forwarded-proto": "http",
    });
    expect(reply.status).toBe(403);
  });
});
