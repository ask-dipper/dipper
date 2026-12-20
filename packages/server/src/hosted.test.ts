// A workspace hosted at one public HTTPS address (concept/hosting.md): a proxy on this machine
// passes requests for that address to the loopback listener. Sign-in, its links, the metadata MCP
// clients discover, and sessions all belong to that address alone, on Dipper's reference hostname
// and on a self-hoster's own.
import { afterEach, describe, expect, it } from "bun:test";
import type { Reply } from "../test/http-harness.ts";
import { connect, startWithApp } from "../test/oauth-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import {
  behindProxy,
  call,
  closeServers as closeSignIns,
  cookiesOf,
  type Started,
} from "../test/sign-in-harness.ts";
import { signInBaseUrl } from "./sign-in.ts";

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
async function host(origin: string): Promise<Workspace> {
  const config = testConfig({ publicUrl: origin });
  const signIn = await startWithApp({ baseUrl: signInBaseUrl(config) ?? "" });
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

describe.each(ORIGINS)("a workspace hosted at %s", (origin) => {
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

  it("refuses its own hostname over HTTP as a page's origin", async () => {
    const workspace = await host(origin);
    const reply = await visit(workspace, "/api/commands/app.list", {
      body: {},
      headers: { origin: origin.replace("https:", "http:") },
    });
    expect(reply.status).toBe(403);
  });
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
