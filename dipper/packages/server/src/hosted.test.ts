// A workspace hosted at one public HTTPS address (concept/hosting.md): a proxy on this machine
// passes requests for that address to the loopback listener. Sign-in, its links, the metadata MCP
// clients discover, and sessions all belong to that address alone, on Dipper's reference hostname
// and on a self-hoster's own.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixtureRepo, pagesUrlOf, readConfig, writeMessage } from "@dipper/core";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { call as request, type Reply } from "../test/http-harness.ts";
import { connect, next, revoke, startWithApp } from "../test/oauth-harness.ts";
import { closeServers, repoDir, startTestServer, testConfig } from "../test/server-harness.ts";
import {
  behindProxy,
  call,
  closeServers as closeSignIns,
  cookiesOf,
  signInAs,
  type Started,
} from "../test/sign-in-harness.ts";
import { proxyHeaderOf } from "./limits.ts";
import { listedIn } from "./sign-in.ts";

afterEach(async () => {
  await closeServers();
  closeSignIns();
});

const REFERENCE = "https://acme.askdipper.com";
const SELF_HOSTED = "https://analytics.example.com";
const ORIGINS = [REFERENCE, SELF_HOSTED];

interface Workspace {
  readonly origin: string;
  /** Sign-in as the hosted listener serves it, for the harnesses that sign in and connect apps. */
  readonly started: Started;
}

/**
 * Starts a workspace's web server behind its public address, with real sign-in at the address the
 * hosted config names. Every call reaches the loopback listener as the proxy sends it.
 */
async function host(
  origin: string,
  dir = repoDir,
  more: Parameters<typeof testConfig>[0] = {},
): Promise<Workspace> {
  const config = testConfig({ publicUrl: origin, repoDir: dir, ...more });
  const signIn = await startWithApp({
    baseUrl: pagesUrlOf(config) ?? "",
    google: true,
    isListed: listedIn(dir),
    proxyHeader: proxyHeaderOf(config),
  });
  const { port } = await startTestServer({ signIn: signIn.signIn }, config);
  behindProxy(port, origin);
  return { origin, started: { ...signIn, port } };
}

/** Calls the workspace as its proxy does: the public Host, and the page's Origin on a POST. */
async function visit(
  workspace: Workspace,
  path: string,
  options: { readonly body?: unknown; readonly headers?: Record<string, string> } = {},
): Promise<Reply> {
  return call(workspace.started.port, path, options.body, options.headers);
}

/** The cookies a reply sets, each as the browser was sent it. */
function setCookies(reply: Reply): string[] {
  const cookies = reply.headers["set-cookie"] ?? [];
  return Array.isArray(cookies) ? cookies : [cookies];
}

/** Asks for a sign-in link as Sam, opens it, and returns the reply that signs Sam in. */
async function openLink(workspace: Workspace): Promise<{ link: URL; opened: Reply }> {
  const asked = await visit(workspace, "/api/auth/sign-in/magic-link", {
    body: { email: "sam@acme.com", callbackURL: "/apps/weekly-sales" },
  });
  expect(asked.status).toBe(200);
  const link = new URL(workspace.started.sent.get("sam@acme.com") ?? "");
  return { link, opened: await visit(workspace, link.pathname + link.search) };
}

const TOOLS_LIST = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

async function listTools(workspace: Workspace, token: string): Promise<Reply> {
  return visit(workspace, "/mcp", {
    body: TOOLS_LIST,
    headers: {
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
      // An MCP client isn't a page, and names no Origin.
      origin: "",
    },
  });
}

/** Every address in the metadata: each value that is a URL, however deep. */
function urlsIn(value: unknown): string[] {
  if (typeof value === "string") {
    return /^https?:\/\//iu.test(value) ? [value] : [];
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  return Object.values(value).flatMap(urlsIn);
}

const SAM = "sam@acme.com";
const FORWARDED = { "x-forwarded-host": "wrong.example", "x-forwarded-proto": "http" };

/** Remote MCP clients send a Bearer token, not a browser Origin or session. */
async function tool(
  site: Started,
  authorization: string,
  name = "run_read_command",
  args: object = { command: "app.list" },
) {
  return request(site.port, "/mcp?as=maya@acme.com", {
    headers: {
      ...FORWARDED,
      cookie: "dipper_as=maya%40acme.com",
      host: new URL(site.baseUrl).host,
      accept: "application/json, text/event-stream",
      authorization,
    },
    body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
}

it("requires sign-in even when the tunnel connects to loopback, but keeps a local picker", async () => {
  const env = {
    DIPPER_REPO: repoDir,
    DIPPER_CUBE_URL: "http://127.0.0.1:1",
    DIPPER_CUBE_SECRET: "test",
    DIPPER_WEB_URL: "http://127.0.0.1:0",
    DIPPER_PUBLIC_URL: REFERENCE,
  };
  for (const url of [...ORIGINS, "https://example.ts.net"]) {
    const config = readConfig({ ...env, DIPPER_PUBLIC_URL: url });
    expect((await rejectionOf(startTestServer({}, config))).message).toContain("needs sign-in");
  }
  expect(() => readConfig({ ...env, DIPPER_AUTH_SECRET: "short" })).toThrow("32 characters");
  const secret = { ...env, DIPPER_AUTH_SECRET: "this-is-a-fake-secret-for-a-test-only" };
  expect(() => readConfig(secret)).toThrow("DIPPER_AUTH_DATABASE_URL");
  expect(() =>
    readConfig({ ...secret, DIPPER_AUTH_DATABASE_URL: "postgres://localhost/test" }),
  ).toThrow("way to sign in");
  const local = await startTestServer();
  const session = await request(local.port, `/api/session?as=${SAM}`);
  expect(JSON.parse(session.body)).toMatchObject({ current: SAM, picked: true });
});

describe.each(ORIGINS)("a workspace hosted at %s", (origin) => {
  it("uses the configured origin for Google, shares and alerts, not forwarded headers", async () => {
    const { started: site } = await host(origin);
    const google = await call(
      site.port,
      "/api/auth/sign-in/social",
      { provider: "google", callbackURL: "/" },
      FORWARDED,
    );
    expect(next(google).searchParams.get("redirect_uri")).toBe(
      `${origin}/api/auth/callback/google`,
    );
    const headers = { ...FORWARDED, cookie: await signInAs(site, SAM) };
    const share = await call(
      site.port,
      "/api/commands/view.open",
      { page: "app", app: "weekly-sales" },
      headers,
    );
    expect(JSON.parse(share.body)).toMatchObject({
      ok: true,
      result: { url: `${origin}/apps/weekly-sales` },
    });
    const mail = writeMessage(
      {
        kind: "paused",
        reason: "test",
        alert: {
          id: "check",
          name: "Check",
          owner: SAM,
          channel: "email",
          note: null,
          state: "paused",
          app: "weekly-sales",
        },
      },
      { timezone: "UTC", pagesUrl: pagesUrlOf(testConfig({ publicUrl: origin })) },
    );
    expect(mail.text).toContain(`${origin}/routines/check`);
    expect(mail.text).toContain(`${origin}/apps/weekly-sales`);
  });

  it("does not reveal who is invited, or mail a link to an unlisted address", async () => {
    const { started: site } = await host(origin);
    const link = async (email: string) =>
      call(
        site.port,
        "/api/auth/sign-in/magic-link",
        { email, callbackURL: "/apps/weekly-sales" },
        FORWARDED,
      );
    const stranger = await link("unlisted@example.org");
    const invited = await link(SAM);
    expect([stranger.status, stranger.body]).toEqual([invited.status, invited.body]);
    expect(site.sentTo).toEqual([SAM]);
  });

  it("emails a link at its public address, which signs the person in there alone", async () => {
    const workspace = await host(origin);
    const { link, opened } = await openLink(workspace);
    expect(link.origin).toBe(origin);
    expect(opened.status).toBe(302);
    expect(new URL(String(opened.headers["location"]), origin).href).toBe(
      `${origin}/apps/weekly-sales`,
    );

    const cookies = setCookies(opened);
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) {
      // HTTPS only, hidden from scripts, and for this host alone: never a parent domain's.
      expect(cookie).toStartWith("__Secure-");
      expect(cookie).toMatch(/;\s*Secure/iu);
      expect(cookie).toMatch(/;\s*HttpOnly/iu);
      expect(cookie).not.toMatch(/;\s*Domain=/iu);
    }

    const session = await visit(workspace, "/api/session", {
      headers: { cookie: cookiesOf(opened) },
    });
    expect(JSON.parse(session.body)).toMatchObject({ current: "sam@acme.com", signedIn: true });
  });

  it("has no picker: ?as= and its cookie name nobody", async () => {
    const workspace = await host(origin);
    for (const [path, headers] of [
      ["/api/session?as=sam@acme.com", {}],
      ["/api/session", { cookie: "dipper_as=sam%40acme.com" }],
    ] as const) {
      const reply = await visit(workspace, path, { headers });
      expect(reply.status).toBe(200);
      expect(reply.headers["set-cookie"]).toBeUndefined();
      expect(reply.headers["cache-control"]).toBe("no-store");
      expect(JSON.parse(reply.body)).toMatchObject({ current: null, picked: false, people: [] });
    }
    const command = await visit(workspace, "/api/commands/app.list?as=sam@acme.com", { body: {} });
    expect(command.status).toBe(401);
  });

  it("tells MCP clients to sign in and send tokens at its public address only", async () => {
    const workspace = await host(origin);
    const resource = await visit(workspace, "/.well-known/oauth-protected-resource/mcp");
    const server = await visit(workspace, "/.well-known/oauth-authorization-server/api/auth");
    expect(JSON.parse(resource.body)).toMatchObject({
      resource: `${origin}/mcp`,
      authorization_servers: [`${origin}/api/auth`],
    });
    expect(JSON.parse(server.body)).toMatchObject({
      issuer: `${origin}/api/auth`,
      authorization_endpoint: `${origin}/api/auth/oauth2/authorize`,
      token_endpoint: `${origin}/api/auth/oauth2/token`,
      revocation_endpoint: `${origin}/api/auth/oauth2/revoke`,
      client_id_metadata_document_supported: true,
    });
    for (const reply of [resource, server]) {
      const urls = urlsIn(JSON.parse(reply.body));
      expect(urls.length).toBeGreaterThan(0);
      expect(urls.filter((url) => !url.startsWith(`${origin}/`))).toEqual([]);
    }

    const refused = await listTools(workspace, "not-a-token");
    expect(refused.status).toBe(401);
    expect(refused.headers["www-authenticate"]).toContain(
      `resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
    );
  });
});

it("limits login attempts per proxy-verified address, not per claimed sender", async () => {
  const { started: site } = await host(SELF_HOSTED);
  const attempt = async (index: number, address: string) =>
    call(
      site.port,
      "/api/auth/sign-in/magic-link",
      { email: `person${String(index)}@example.org` },
      { "x-forwarded-for": address, "x-dipper-auth-ip": `192.0.2.${String(index)}` },
    );
  for (const index of [1, 2, 3]) {
    expect((await attempt(index, "198.51.100.1")).status).toBe(200);
  }
  expect((await attempt(4, "198.51.100.1")).status).toBe(429);
  expect((await attempt(5, "198.51.100.2")).status).toBe(200);
  expect(site.sentTo).toEqual([]);
});

it("limits a tunnel's visitors by its own header, whatever X-Forwarded-For they send", async () => {
  const { started: site } = await host(SELF_HOSTED, repoDir, {
    clientIpHeader: "cf-connecting-ip",
  });
  const attempt = async (index: number, address: string) =>
    call(
      site.port,
      "/api/auth/sign-in/magic-link",
      { email: `person${String(index)}@example.org` },
      { "cf-connecting-ip": address, "x-forwarded-for": `192.0.2.${String(index)}` },
    );
  for (const index of [1, 2, 3]) {
    expect((await attempt(index, "203.0.113.1")).status).toBe(200);
  }
  expect((await attempt(4, "203.0.113.1")).status).toBe(429);
  expect((await attempt(5, "203.0.113.2")).status).toBe(200);
});

it("never echoes a rejected request's private parameters to the HTTP client or log", async () => {
  const { started: site } = await host(SELF_HOSTED);
  const privateValue = "synthetic-private-marker";
  const recorded = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  try {
    const bad = await request(site.port, `/api/commands/app.list?key=${privateValue}`, {
      body: `not json: ${privateValue}`,
      headers: { host: new URL(SELF_HOSTED).host, authorization: `Bearer ${privateValue}` },
    });
    expect(bad.status).toBe(400);
    expect(bad.body).not.toContain(privateValue);
    const lines = JSON.stringify(recorded.mock.calls);
    expect(lines).toContain("request_rejected");
    expect(lines).not.toContain(privateValue);
  } finally {
    recorded.mockRestore();
  }
});

it("keeps a browser signed in for a week after its last use, as it does a CLI", async () => {
  const workspace = await host(REFERENCE);
  const cookie = cookiesOf((await openLink(workspace)).opened);
  const listApps = async () =>
    visit(workspace, "/api/commands/app.list", { body: {}, headers: { cookie } });
  expect(setCookies(await listApps())).toEqual([]);

  // Two days on, the sign-in is renewed, so the browser must be told to keep its cookie longer too.
  const left = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  workspace.started.database.prepare(`UPDATE "session" SET "expiresAt" = ?`).run(left);
  const renewed = setCookies(await listApps());
  expect(renewed).toHaveLength(1);
  expect(renewed[0]).toStartWith(cookie);
  expect(renewed[0]).toContain("Max-Age=604800");
  expect(setCookies(await listApps())).toEqual([]);

  // A page that is no longer signed in never clears a cookie a newer sign-in may have set.
  workspace.started.database.exec(`DELETE FROM "session"`);
  const ended = await listApps();
  expect(ended.status).toBe(401);
  expect(setCookies(ended)).toEqual([]);
});

it("shows a viewer the same permitted apps on both surfaces and stops a revoked connection", async () => {
  const workspace = await host(REFERENCE);
  const { started } = workspace;
  const { token, refresh, cookie } = await connect(started);
  const access = `Bearer ${token}`;
  const browser = await visit(workspace, "/api/commands/app.list", {
    body: {},
    headers: { cookie },
  });
  for (const reply of [browser, await tool(started, access)]) {
    expect(reply.status).toBe(200);
    expect(reply.body).toContain("weekly-sales");
    expect(reply.body).not.toContain('"margins"');
  }
  expect((await revoke(started, refresh)).status).toBe(200);
  expect((await tool(started, access)).status).toBe(401);
  const session = await visit(workspace, "/api/session", { headers: { cookie } });
  expect(JSON.parse(session.body)).toMatchObject({ current: SAM, role: "viewer" });
});

it("enforces the same role and Lock on both surfaces, and read-only consent even for an editor", async () => {
  const dir = await fixtureRepo();
  const file = join(dir, "apps/weekly-sales/app.yaml");
  await writeFile(file, `${await readFile(file, "utf8")}\nlocked: true\nowner: maya@acme.com\n`);
  const { started: site } = await host(REFERENCE, dir);
  const input = { app: "weekly-sales", title: "Rename" };
  const asked = "read write offline_access";
  const rename = async (token: string) =>
    tool(site, `Bearer ${token}`, "run_write_command", { command: "app.set", input });
  for (const [email, reason] of [
    [SAM, "editor"],
    ["priya@acme.com", "locked"],
  ] as const) {
    const { token, cookie } = await connect(site, { cookie: await signInAs(site, email), asked });
    const web = await call(site.port, "/api/commands/app.set", input, { cookie });
    expect(JSON.parse(web.body)).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(web.body).toContain(reason);
    expect((await rename(token)).body).toContain(reason);
  }
  const { token } = await connect(site, {
    cookie: await signInAs(site, "maya@acme.com"),
    asked,
    granted: "read offline_access",
  });
  expect((await tool(site, `Bearer ${token}`)).body).toContain('"margins"');
  expect((await rename(token)).body).toContain("This connection to Dipper only reads");
});

describe("two hosted workspaces", () => {
  it("keep their sessions apart", async () => {
    const acme = await host(REFERENCE);
    const other = await host(SELF_HOSTED);
    const cookie = cookiesOf((await openLink(acme)).opened);
    const own = await visit(acme, "/api/session", { headers: { cookie } });
    expect(JSON.parse(own.body)).toMatchObject({ current: "sam@acme.com" });

    const elsewhere = await visit(other, "/api/session", { headers: { cookie } });
    expect(JSON.parse(elsewhere.body)).toMatchObject({ current: null, signedIn: false });
    const command = await visit(other, "/api/commands/app.list", {
      body: {},
      headers: { cookie },
    });
    expect(command.status).toBe(401);
  });

  it("keep an app's access token to the workspace that gave it", async () => {
    const acme = await host(REFERENCE);
    const other = await host(SELF_HOSTED);
    // Sam signs in, allows the app, and the app trades its code, all through the public address.
    const { token } = await connect(acme.started);
    expect((await listTools(acme, token)).status).toBe(200);
    expect((await listTools(other, token)).status).toBe(401);
    expect(await other.started.signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
  });

  it("answer only at their own hostname", async () => {
    const acme = await host(REFERENCE);
    const host2 = new URL(SELF_HOSTED).host;
    for (const path of ["/api/session", "/api/auth/get-session", "/mcp"]) {
      const reply = await visit(acme, path, { headers: { host: host2 } });
      expect(reply.status).toBe(403);
    }
  });
});
