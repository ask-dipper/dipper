// The web server's API over the fixture client. No command here reaches Cube.
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Config } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { call as callServer, portOf } from "../test/http-harness.ts";
import { startServer, type ServerOptions } from "./server.ts";
import { repoDir, testConfig } from "../test/server-harness.ts";
import { listedIn, startSignIn } from "./sign-in.ts";
import { addLogSink, type LogLine } from "./telemetry/log.ts";

const config = testConfig();
let server: Server;
let port: number;
let host: string;

/** Starts the server with this config, and points `call` at it. */
async function start(withConfig: Config, options: ServerOptions = { dev: false }) {
  server = await startServer(withConfig, options);
  port = portOf(server);
  host = `${new URL(withConfig.webUrl ?? config.webUrl).hostname}:${String(port)}`;
}

beforeAll(async () => start(config));

afterAll(() => {
  server.close();
});

interface Reply {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: unknown;
}

/**
 * Calls the server. A string body goes as it is, and anything else as JSON. A reply sent as an
 * event stream is read from its first event, and an empty reply has no body.
 */
async function call(
  path: string,
  options: {
    body?: unknown;
    cookie?: string;
    accept?: string;
    authorization?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<Reply> {
  const { cookie, accept, authorization } = options;
  const headers: Record<string, string> = {
    host,
    ...options.headers,
    ...(cookie === undefined ? {} : { cookie }),
    ...(accept === undefined ? {} : { accept }),
    ...(authorization === undefined ? {} : { authorization }),
  };
  const reply = await callServer(port, path, { body: options.body, headers });
  const json = /^data: (.*)$/m.exec(reply.body)?.[1] ?? reply.body;
  const body: unknown = json === "" ? undefined : JSON.parse(json);
  return { status: reply.status, headers: reply.headers, body };
}

describe("every reply", () => {
  it("keeps session data and command replies out of caches, including refusals", async () => {
    const replies = [
      await call("/api/session?as=sam@acme.com"),
      await call("/api/commands/app.list?as=sam@acme.com", { body: {} }),
      await call("/api/commands/app.list", { body: {} }),
    ];
    for (const { headers } of replies) {
      expect(headers["cache-control"]).toBe("no-store");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["x-content-type-options"]).toBe("nosniff");
    }
  });

  it("forbids other sites to show it in a frame, where a click could allow an app", async () => {
    const reply = await call("/api/session");
    expect(reply.headers["x-frame-options"]).toBe("DENY");
    expect(reply.headers["content-security-policy"]).toBe("frame-ancestors 'none'");
  });
});

const PICK_FIRST = "Pick who you are viewing as first.";
const CONVERSATIONS = "/api/chat/conversations";
const AppListBody = Type.Object({
  ok: Type.Literal(true),
  result: Type.Array(Type.Record(Type.String(), Type.Unknown())),
});
const McpAppsBody = Type.Object({
  result: Type.Object({
    structuredContent: Type.Object({
      result: Type.Array(Type.Record(Type.String(), Type.Unknown())),
    }),
  }),
});

describe("the command API", () => {
  it("runs a read command as the person in ?as and keeps them in a cookie", async () => {
    const reply = await call("/api/commands/app.list?as=sam@acme.com", { body: {} });
    const apps = Value.Parse(AppListBody, reply.body).result;
    expect(apps.find((app) => app["id"] === "products")).toBeDefined();
    expect(apps.find((app) => app["id"] === "weekly-sales")).toMatchObject({
      id: "weekly-sales",
      title: "Weekly sales",
      visibility: "workspace",
    });
    expect(reply.headers["set-cookie"]).toEqual([
      expect.stringContaining("dipper_as=sam%40acme.com"),
    ]);
  });

  it("reads the person from the cookie", async () => {
    const reply = await call("/api/commands/app.list", {
      body: {},
      cookie: "dipper_as=maya%40acme.com",
    });
    const ids = Value.Parse(AppListBody, reply.body).result.map((app) => app["id"]);
    expect(ids).toContain("margins");
    expect(ids).toContain("products");
    expect(ids).toContain("weekly-sales");
  });

  it("ignores an invalid picker cookie without failing the request", async () => {
    expect(await call("/api/session", { cookie: "dipper_as=%E0%A4%A" })).toMatchObject({
      status: 200,
      body: { current: null },
    });
  });

  it("keeps equals signs in the picker cookie's value", async () => {
    expect(
      await call("/api/session", { cookie: "unrelated=1; dipper_as=sam=ops%40acme.com" }),
    ).toMatchObject({ body: { current: "sam=ops@acme.com" } });
  });

  it("refuses a request with no person, and one access.yaml doesn't list", async () => {
    // Without sign-in there is nothing to sign in to again, so the status is 403, as the chat's is.
    const nobody = {
      status: 403,
      body: { ok: false, error: { code: "forbidden", message: PICK_FIRST } },
    };
    for (const path of ["/api/commands/app.list", "/api/downloads/dataset", CONVERSATIONS]) {
      expect(await call(path, { body: {} })).toMatchObject(nobody);
    }
    expect(await call("/api/commands/app.list?as=eve@acme.com", { body: {} })).toMatchObject({
      status: 200,
      body: { ok: false, error: { code: "forbidden" } },
    });
  });

  it("keeps rejected source credentials out of parser errors and logs", async () => {
    const logged = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      const reply = await call("/api/commands/source.key.set", {
        body: '{"value":private-text}',
      });
      expect(reply.status).toBe(400);
      expect(JSON.stringify(reply.body)).not.toContain("private");
      expect(JSON.stringify(logged.mock.calls)).not.toContain("private");
      expect(reply.body).toEqual({
        ok: false,
        error: { code: "invalid_input", message: "The request body must be valid JSON." },
      });
    } finally {
      logged.mockRestore();
    }
  });

  it("answers a body that isn't JSON, or is over 1 MB, with a failure and no stack trace", async () => {
    const path = "/api/commands/app.list?as=sam@acme.com";
    // The server logs each rejected request by its status, which stays out of the test's output.
    const logged = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const replies = [
      await call(path, { body: "{not json" }),
      await call(path, { body: { text: "x".repeat(1_100_000) } }),
    ];
    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
    expect(replies).toMatchObject([
      { status: 400, body: { ok: false, error: { code: "invalid_input" } } },
      { status: 413, body: { ok: false, error: { code: "invalid_input" } } },
    ]);
    // A stack frame ends in a file's line and column, such as json.js:92:19).
    expect(JSON.stringify(replies)).not.toMatch(/:\d+:\d+\)/);
  });

  it("lists the people the picker offers, with the current one and no way to sign in", async () => {
    expect(await call("/api/session", { cookie: "dipper_as=sam%40acme.com" })).toMatchObject({
      body: {
        people: [
          { email: "maya@acme.com", role: "editor", admin: true },
          { email: "sam@acme.com", role: "viewer", admin: false },
          { email: "priya@acme.com", role: "editor", admin: false },
          { email: "dev@acme.com", role: "developer", admin: false },
          { email: "support@dipper.dev", role: "developer", admin: false, support: true },
        ],
        current: "sam@acme.com",
        signedIn: false,
        admin: false,
        role: "viewer",
        methods: [],
      },
    });
  });

  it("serves custom app frames from their own URL with a strict sandbox nonce CSP and SAMEORIGIN framing", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-frame-test-"));
    const running = await startServer(
      { ...config, webUrl: "http://127.0.0.1:0", dataDir },
      { dev: false },
    );
    const framePort = portOf(running);
    const frameHost = `127.0.0.1:${String(framePort)}`;
    try {
      const created = await callServer(
        framePort,
        "/api/commands/app.custom.create?as=maya@acme.com",
        {
          headers: { host: frameHost },
          body: {
            app: "frame-csp-check",
            title: "Frame CSP Check",
            files: {
              "src/App.tsx":
                "export default function App() { return <main>Built CSP OK</main>; }\n",
            },
          },
        },
      );
      expect(created.status).toBe(200);
      expect(JSON.parse(created.body)).toMatchObject({ ok: true });

      const frame = await callServer(
        framePort,
        "/api/custom-apps/frame-csp-check/frame?draft=1&as=maya@acme.com",
        { headers: { host: frameHost } },
      );
      expect(frame.status).toBe(200);
      expect(frame.headers["content-type"]).toContain("text/html");
      expect(frame.headers["x-frame-options"]).toBe("SAMEORIGIN");
      const csp = String(frame.headers["content-security-policy"] ?? "");
      expect(csp).toContain("sandbox allow-scripts");
      expect(csp).toMatch(/script-src 'nonce-[A-Za-z0-9+/=]+'/);
      expect(csp).toContain("connect-src 'none'");
      expect(csp).toContain("frame-ancestors 'self'");
      expect(frame.body).toContain("Built CSP OK");

      const viewerDraft = await callServer(
        framePort,
        "/api/custom-apps/frame-csp-check/frame?draft=1&as=sam@acme.com",
        { headers: { host: frameHost } },
      );
      expect(viewerDraft.status).toBe(403);
    } finally {
      running.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("refuses to start at an address other than this machine without sign-in", async () => {
    expect(
      (
        await rejectionOf(
          startServer({ ...config, webUrl: "https://acme.dipper.example" }, { dev: false }),
        )
      ).message,
    ).toMatch("needs sign-in");
    expect(
      (
        await rejectionOf(
          startServer({ ...config, publicUrl: "https://acme.dipper.example" }, { dev: false }),
        )
      ).message,
    ).toMatch("needs sign-in");
  });

  it("warns at startup when the sandbox has no kernel runtime", async () => {
    const lines: LogLine[] = [];
    const stopLog = addLogSink((line) => {
      lines.push(line);
    });
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    let started: Server | undefined;
    try {
      started = await startServer(
        { ...config, sandbox: { image: "dipper-sandbox:local" } },
        { dev: false },
      );
      started.close();
      started = await startServer(
        { ...config, sandbox: { image: "dipper-sandbox:local", runtime: "runsc" } },
        { dev: false },
      );
      started.close();
      started = undefined;
    } finally {
      started?.close();
      stderr.mockRestore();
      stopLog();
    }
    expect(lines).toEqual([
      {
        level: "warn",
        event: "sandbox_without_runtime",
        fields: { image: "dipper-sandbox:local" },
      },
    ]);
  });
});

/** Sign-in for the fixture client. A test can observe delivery of its link. */
async function fixtureSignIn(delivered?: (link: string) => void) {
  return startSignIn({
    secret: "a-test-secret-that-is-at-least-32-characters",
    baseUrl: "http://127.0.0.1",
    database: new DatabaseSync(":memory:"),
    trustLoopbackProxy: delivered !== undefined,
    sendLink: async (email, link) => {
      if (email === "sam@acme.com") {
        delivered?.(link);
      }
      return Promise.resolve();
    },
    isListed: listedIn(repoDir),
  });
}

/** A reply from token.create, with the token. */
const Made = Type.Object({ result: Type.Object({ token: Type.String() }) });

/** Follow the actual emailed link. Use a separate test client address because Better Auth's
 * in-memory limits are shared with other servers in the same worker. */
async function signInSam(delivered: Promise<string>): Promise<string> {
  const requested = await call("/api/auth/sign-in/magic-link", {
    headers: { "x-forwarded-for": "192.0.2.77" },
    body: { email: "sam@acme.com" },
  });
  expect(requested.status).toBe(200);
  const link = new URL(await delivered);
  const opened = await call(link.pathname + link.search);
  expect(opened.headers["referrer-policy"]).toBe("no-referrer");
  expect(opened.headers["cache-control"]).toContain("no-store");
  const cookies = opened.headers["set-cookie"] ?? [];
  return (Array.isArray(cookies) ? cookies : [cookies])
    .map((text) => text.split(";")[0])
    .join("; ");
}

describe("sign-in", () => {
  const delivery = Promise.withResolvers<string>();
  // One address may ask for 3 links a minute, so Sam signs in once for these tests.
  let cookie: string;

  beforeAll(async () => {
    server.close();
    await start(config, { dev: false, signIn: await fixtureSignIn(delivery.resolve) });
    cookie = await signInSam(delivery.promise);
  });

  afterAll(async () => start(config));

  it("asks the browser to clear older cached responses on sign-out", async () => {
    const reply = await call("/api/auth/sign-out", { body: {} });
    expect(reply.status).toBe(200);
    expect(reply.headers["clear-site-data"]).toBe('"cache"');
    expect(reply.headers["cache-control"]).toContain("no-store");
  });

  it("asks a person who hasn't signed in or picked anyone to sign in", async () => {
    expect(await call("/api/session")).toMatchObject({
      body: { current: null, signedIn: false, methods: ["email"] },
    });
    expect(await call("/api/commands/app.list", { body: {} })).toMatchObject({
      status: 401,
      body: { ok: false, error: { code: "forbidden", message: "Sign in first." } },
    });
  });

  it("runs commands as the person who followed their emailed link", async () => {
    expect(await call("/api/session", { cookie })).toMatchObject({
      body: {
        current: "sam@acme.com",
        signedIn: true,
        admin: false,
        role: "viewer",
        groups: ["everyone", "marketing"],
        admins: ["maya@acme.com"],
      },
    });
    const appReply = await call("/api/commands/app.list", { body: {}, cookie });
    const appIds = Value.Parse(AppListBody, appReply.body).result.map((app) => app["id"]);
    expect(appIds).toContain("products");
    expect(appIds).toContain("weekly-sales");
  });

  it("lets a signed-in person make a token, which reads the web API and MCP but changes nothing", async () => {
    const made = await call("/api/commands/token.create", {
      body: { name: "Script", days: 7 },
      cookie,
    });
    expect(made.body).toMatchObject({ ok: true, result: { owner: "sam@acme.com" } });
    const authorization = `Bearer ${Value.Parse(Made, made.body).result.token}`;

    const tokenApps = await call("/api/commands/app.list", { body: {}, authorization });
    const tokenIds = Value.Parse(AppListBody, tokenApps.body).result.map((app) => app["id"]);
    expect(tokenIds).toContain("products");
    expect(tokenIds).toContain("weekly-sales");
    const mcp = await call("/mcp", {
      accept: "application/json, text/event-stream",
      authorization,
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_apps", arguments: {} },
      },
    });
    expect(mcp.headers["cache-control"]).toContain("no-store");
    expect(mcp.headers["cache-control"]).toContain("no-transform");
    const mcpIds = Value.Parse(McpAppsBody, mcp.body).result.structuredContent.result.map(
      (app) => app["id"],
    );
    expect(mcpIds).toContain("products");
    expect(mcpIds).toContain("weekly-sales");
    for (const [name, input] of [
      ["token.create", { name: "Another", days: 90 }],
      ["token.list", {}],
    ] as const) {
      expect(await call(`/api/commands/${name}`, { body: input, authorization })).toMatchObject({
        body: { ok: false, error: { code: "forbidden" } },
      });
    }
  });
});

// A hosted server, and one on this machine that a tunnel reaches at a public address.
describe.each([
  ["at an address other than this machine", { webUrl: "http://acme.dipper.example:0" }],
  ["behind a public address", { publicUrl: "https://acme.dipper.example" }],
])("a web server %s", (_where, address) => {
  beforeAll(async () => {
    server.close();
    await start({ ...config, ...address }, { dev: false, signIn: await fixtureSignIn() });
  });

  afterAll(async () => start(config));

  it("allows its configured browser address but rejects an unrelated origin", async () => {
    const origin = "publicUrl" in address ? address.publicUrl : `http://${host}`;
    const headers = { host: new URL(origin).host, origin };
    const reply = await call("/api/session?as=sam@acme.com", { headers });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ current: null, people: [] });
    expect(reply.headers["set-cookie"]).toBeUndefined();
    expect(await call("/.well-known/oauth-protected-resource/mcp", { headers })).toMatchObject({
      status: 200,
    });
    expect(
      await call("/api/session", { headers: { ...headers, origin: "https://evil.example" } }),
    ).toMatchObject({ status: 403 });
  });

  it("ignores ?as= and the picker's cookie, and offers no picker", async () => {
    const reply = await call("/api/session?as=sam@acme.com", {
      cookie: "dipper_as=sam%40acme.com",
    });
    expect(reply.headers["set-cookie"]).toBeUndefined();
    expect(reply.body).toMatchObject({ current: null, signedIn: false, people: [] });
    expect(await call("/api/commands/app.list?as=sam@acme.com", { body: {} })).toMatchObject({
      body: { ok: false, error: { code: "forbidden" } },
    });
  });

  it("answers MCP as the person in ?as with the reply that starts an app's sign-in", async () => {
    const reply = await call("/mcp?as=sam@acme.com", {
      headers: { host: `127.0.0.1:${String(port)}` },
      accept: "application/json, text/event-stream",
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_apps" } },
    });
    expect(reply.status).toBe(401);
    expect(reply.headers["www-authenticate"]).toBe(
      'Bearer resource_metadata="http://127.0.0.1/.well-known/oauth-protected-resource/mcp", scope="read write offline_access"',
    );
    expect(JSON.stringify(reply.body)).not.toContain("weekly-sales");
  });

  it("tells an app where to sign in, at the addresses MCP clients look", async () => {
    // The addresses don't depend on how the server is reached, so one case is enough.
    if (!("webUrl" in address)) {
      return;
    }
    expect(await call("/.well-known/oauth-protected-resource/mcp")).toMatchObject({
      body: {
        resource: "http://127.0.0.1/mcp",
        authorization_servers: ["http://127.0.0.1/api/auth"],
        scopes_supported: ["read", "write"],
      },
    });
    expect(await call("/.well-known/oauth-authorization-server/api/auth")).toMatchObject({
      body: { client_id_metadata_document_supported: true },
    });
  });
});
