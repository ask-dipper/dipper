// An MCP client signing in as a person, through Better Auth's OAuth provider, from the request that
// starts it to the token /mcp reads. The app's client file is served without the network.
import { createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { afterEach, describe, expect, it, vi, setSystemTime } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import type { Reply } from "../test/http-harness.ts";
import { tokenReader } from "./oauth.ts";
import { call, closeServers, signInAs, start, type Started } from "../test/sign-in-harness.ts";

afterEach(() => {
  closeServers();
  setSystemTime();
});

const ISSUER = "https://dipper.example";

/** Makes a key and a token whose header names it, without starting Better Auth or fetching keys. */
async function signedToken(kid: string) {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const key = { ...(await exportJWK(publicKey)), kid };
  const jwt = await new SignJWT({
    sub: "sam",
    email: "sam@acme.com",
    scope: "read",
    azp: "test-app",
  })
    .setProtectedHeader({ alg: "ES256", kid, typ: "at+jwt" })
    .setIssuer(`${ISSUER}/api/auth`)
    .setAudience(`${ISSUER}/mcp`)
    .setExpirationTime("1h")
    .sign(privateKey);
  return { key, bearer: `Bearer ${jwt}` };
}

describe("signing key cache", () => {
  it("shares one pending load and reuses the resolver until the keys expire", async () => {
    setSystemTime(Date.now());
    const signed = await signedToken("active");
    const firstLoad = Promise.withResolvers<JSONWebKeySet>();
    const keys = vi
      .fn()
      .mockReturnValueOnce(firstLoad.promise)
      .mockResolvedValue({
        keys: [signed.key],
      });
    const read = tokenReader(ISSUER, keys, async ({ sub }) => Promise.resolve(sub === "sam"));
    const reads = [read(signed.bearer), read(signed.bearer), read(signed.bearer)];
    firstLoad.resolve({ keys: [signed.key] });
    expect(await Promise.all(reads)).toEqual(
      Array.from({ length: 3 }, () => ({
        email: "sam@acme.com",
        scope: "read",
        via: "app",
      })),
    );
    expect(await read(signed.bearer)).toBeDefined();
    expect(keys).toHaveBeenCalledTimes(1);

    setSystemTime(Date.now() + 10 * 60_000);
    expect(await read(signed.bearer)).toBeDefined();
    expect(keys).toHaveBeenCalledTimes(2);
  });

  it("picks up rotated keys on a miss and limits repeated misses", async () => {
    setSystemTime(Date.now());
    const active = await signedToken("active");
    const rotated = await signedToken("rotated");
    const unknown = await signedToken("unknown");
    const keys = vi
      .fn()
      .mockResolvedValueOnce({ keys: [active.key] })
      .mockResolvedValue({ keys: [active.key, rotated.key] });
    const read = tokenReader(ISSUER, keys, async ({ sub }) => Promise.resolve(sub === "sam"));
    expect(await read(active.bearer)).toBeDefined();
    setSystemTime(Date.now() + 31_000);

    const results = await Promise.all([read(rotated.bearer), read(rotated.bearer)]);
    for (const result of results) {
      expect(result).toEqual({ email: "sam@acme.com", scope: "read", via: "app" });
    }
    expect(keys).toHaveBeenCalledTimes(2);

    expect(await read(unknown.bearer)).toBeUndefined();
    setSystemTime(Date.now() + 31_000);
    const { bearer: other } = await signedToken("different-unknown");
    expect(await Promise.all([read(unknown.bearer), read(other), read(unknown.bearer)])).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(keys).toHaveBeenCalledTimes(3);
  });

  it("retries failed loads without letting unknown keys flood a failing refresh", async () => {
    setSystemTime(Date.now());
    const active = await signedToken("active");
    const rotated = await signedToken("rotated");
    const keys = vi
      .fn()
      .mockRejectedValueOnce(new Error("Initial load failed"))
      .mockResolvedValueOnce({ keys: [active.key] })
      .mockRejectedValueOnce(new Error("Refresh failed"))
      .mockResolvedValue({ keys: [active.key, rotated.key] });
    const read = tokenReader(ISSUER, keys, async ({ sub }) => Promise.resolve(sub === "sam"));
    expect((await rejectionOf(read(active.bearer))).message).toMatch("Initial load failed");
    expect(await read(active.bearer)).toBeDefined();

    setSystemTime(Date.now() + 31_000);
    expect((await rejectionOf(read(rotated.bearer))).message).toMatch("Refresh failed");
    expect(await read(rotated.bearer)).toBeUndefined();
    expect(await read(active.bearer)).toBeDefined();
    expect(keys).toHaveBeenCalledTimes(3);

    setSystemTime(Date.now() + 31_000);
    expect(await read(rotated.bearer)).toBeDefined();
    expect(keys).toHaveBeenCalledTimes(4);
  });
});

const CLIENT_ID = "https://app.example/oauth/client.json";
const CALLBACK = "https://app.example/callback";
const VERIFIER = "a-code-verifier-that-is-long-enough-for-pkce-0123456789";

/** Serves the app's client file, as the app publishes it at its client ID. */
async function clientFile(input: string | URL | Request): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== CLIENT_ID) {
    return Promise.resolve(new Response(null, { status: 404 }));
  }
  const file = {
    client_id: CLIENT_ID,
    client_name: "Test App",
    redirect_uris: [CALLBACK],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
  return Promise.resolve(Response.json(file, { headers: { "cache-control": "max-age=3600" } }));
}

const startWithApp = async () => start({ fetchClientFile: clientFile });

/** The path of the request an app sends a person's browser to, to start sign-in. */
function authorizePath(started: Started, scope = "read offline_access"): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: CALLBACK,
    scope,
    state: "app-state",
    code_challenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${started.baseUrl}/mcp`,
  });
  return `/api/auth/oauth2/authorize?${query.toString()}`;
}

/** A string field of a JSON reply. */
function field(body: unknown, name: string): string {
  const value: unknown =
    typeof body === "object" && body !== null && name in body
      ? Object.entries(body).find(([key]) => key === name)?.[1]
      : undefined;
  return typeof value === "string" ? value : "";
}

/** Where a reply sends the browser, from its Location header or its JSON. */
function next(reply: Reply): URL {
  const location = reply.headers["location"];
  const url = typeof location === "string" ? location : field(JSON.parse(reply.body), "url");
  return new URL(url, "http://127.0.0.1");
}

/** Trades the code in the app's callback for an access and a refresh token, as the app does. */
async function exchangeCode(started: Started, callback: URL): Promise<Reply> {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: callback.searchParams.get("code") ?? "",
    redirect_uri: CALLBACK,
    client_id: CLIENT_ID,
    code_verifier: VERIFIER,
    resource: `${started.baseUrl}/mcp`,
  });
  return call(started.port, "/api/auth/oauth2/token", form.toString());
}

async function tokensFor(started: Started, callback: URL): Promise<[string, string]> {
  const reply = await exchangeCode(started, callback);
  expect(reply.status).toBe(200);
  const tokens: unknown = JSON.parse(reply.body);
  const pair: [string, string] = [field(tokens, "access_token"), field(tokens, "refresh_token")];
  expect(pair).not.toContain("");
  return pair;
}

/**
 * Signs Sam in, allows the app, and returns its callback. The app asks for
 * `asked` scopes, and Sam allows `granted`, or all of them.
 */
async function approve(
  started: Started,
  scopes: { readonly asked?: string; readonly granted?: string } = {},
): Promise<{ cookie: string; callback: URL }> {
  const cookie = await signInAs(started, "sam@acme.com");
  const path = authorizePath(started, scopes.asked);
  const asked = await call(started.port, path, undefined, { cookie });
  const allow = next(asked);
  expect(allow.pathname).toBe("/connect/allow");
  const answer = { accept: true, oauth_query: allow.search.slice(1) };
  const allowed = await call(
    started.port,
    "/api/auth/oauth2/consent",
    scopes.granted === undefined ? answer : { ...answer, scope: scopes.granted },
    { cookie },
  );
  const callback = next(allowed);
  expect(callback.origin + callback.pathname).toBe(CALLBACK);
  expect(callback.searchParams.get("state")).toBe("app-state");
  return { cookie, callback };
}

async function connect(
  started: Started,
  scopes?: { readonly asked?: string; readonly granted?: string },
) {
  const { cookie, callback } = await approve(started, scopes);
  const [token, refresh] = await tokensFor(started, callback);
  return { cookie, token, refresh };
}

describe("an MCP client signing in as a person", () => {
  it("sends someone who hasn't signed in to the sign-in page", async () => {
    const started = await startWithApp();
    const asked = await call(started.port, authorizePath(started));
    expect(next(asked).pathname).toBe("/connect");
  });

  it("continues from the sign-in page to the consent page once the person signs in", async () => {
    const started = await startWithApp();
    const consentPage = next(await call(started.port, authorizePath(started)));
    const cookie = await signInAs(started, "sam@acme.com");
    const continued = await call(
      started.port,
      "/api/auth/oauth2/continue",
      { postLogin: true, oauth_query: consentPage.search.slice(1) },
      { cookie },
    );
    expect(next(continued).pathname).toBe("/connect/allow");
  });

  it("asks once to allow the app, and then gives it a token /mcp reads as the person", async () => {
    const started = await startWithApp();
    const { cookie, token } = await connect(started);
    expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toEqual({
      email: "sam@acme.com",
      scope: "read",
      via: "app",
    });

    const again = await call(started.port, authorizePath(started), undefined, { cookie });
    expect(next(again).origin + next(again).pathname).toBe(CALLBACK);
  });

  it("lets an app write when the person allows what it asked for, and only read when they allow reading only", async () => {
    const asked = "read write offline_access";
    const writer = await startWithApp();
    const { token } = await connect(writer, { asked });
    expect(await writer.signIn.mcpPersonOf(`Bearer ${token}`)).toEqual({
      email: "sam@acme.com",
      scope: "write",
      via: "app",
    });
    const reader = await startWithApp();
    const narrowed = await connect(reader, { asked, granted: "read offline_access" });
    expect(await reader.signIn.mcpPersonOf(`Bearer ${narrowed.token}`)).toEqual({
      email: "sam@acme.com",
      scope: "read",
      via: "app",
    });
  });

  it("grants the developer profile when approved and narrows back to analyst without developer scope", async () => {
    const asked = "read write developer offline_access";
    const full = await startWithApp();
    const { token } = await connect(full, { asked });
    expect(await full.signIn.mcpPersonOf(`Bearer ${token}`)).toEqual({
      email: "sam@acme.com",
      scope: "write",
      via: "app",
      profile: "developer",
    });
    const analyst = await startWithApp();
    const narrowed = await connect(analyst, { asked, granted: "read write offline_access" });
    expect(await analyst.signIn.mcpPersonOf(`Bearer ${narrowed.token}`)).toEqual({
      email: "sam@acme.com",
      scope: "write",
      via: "app",
    });
  });

  it("names the app for the consent page from its client file", async () => {
    const started = await startWithApp();
    const cookie = await signInAs(started, "sam@acme.com");
    await call(started.port, authorizePath(started), undefined, { cookie });
    const query = new URLSearchParams({ client_id: CLIENT_ID });
    const app = await call(
      started.port,
      `/api/auth/oauth2/public-client?${query.toString()}`,
      undefined,
      {
        cookie,
      },
    );
    expect(JSON.parse(app.body)).toMatchObject({ client_id: CLIENT_ID, client_name: "Test App" });
  });

  it("gives the app a new token for its refresh token, which /mcp reads as the person", async () => {
    const started = await startWithApp();
    const { refresh } = await connect(started);
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refresh,
      client_id: CLIENT_ID,
      resource: `${started.baseUrl}/mcp`,
    });
    const reply = await call(started.port, "/api/auth/oauth2/token", form.toString());
    expect(reply.status).toBe(200);
    const token = field(JSON.parse(reply.body), "access_token");
    expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toEqual({
      email: "sam@acme.com",
      scope: "read",
      via: "app",
    });
  });

  it("stops reading the token once access.yaml no longer lists the person", async () => {
    const started = await startWithApp();
    const { token } = await connect(started);
    expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toEqual({
      email: "sam@acme.com",
      scope: "read",
      via: "app",
    });
    started.listed.delete("sam@acme.com");
    expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
    started.listed.add("sam@acme.com");
    expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
  });

  it("does not revive a former app's access after a new sign-in and consent", async () => {
    const started = await startWithApp();
    const { token } = await connect(started, { asked: "read write offline_access" });
    const { signIn } = started;
    await signIn.tokens.revokeAll("sam@acme.com");
    expect(await signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
    const current = await connect(started);
    expect(await signIn.mcpPersonOf(`Bearer ${current.token}`)).toEqual({
      email: "sam@acme.com",
      via: "app",
      scope: "read",
    });
    expect(await signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
    const session = await call(started.port, "/api/auth/get-session", undefined, {
      cookie: current.cookie,
    });
    expect(JSON.parse(session.body)).not.toHaveProperty("user.accessVersion");
    await signIn.tokens.revokeAll("sam@acme.com");
    expect(await signIn.mcpPersonOf(`Bearer ${current.token}`)).toBeUndefined();
  });

  it("refuses an outstanding code when the person has been removed", async () => {
    const started = await startWithApp();
    const { callback } = await approve(started);
    await started.signIn.tokens.revokeAll("sam@acme.com");
    const reply = await exchangeCode(started, callback);
    expect(reply.status).toBe(400);
    expect(JSON.parse(reply.body)).toMatchObject({
      error: "invalid_request",
      error_description: "session no longer exists",
    });
  });

  it("revokes a removed person's offline grants while keeping the account", async () => {
    const started = await startWithApp();
    const { refresh } = await connect(started);
    await started.signIn.tokens.revokeAll("sam@acme.com");
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refresh,
      client_id: CLIENT_ID,
      resource: `${started.baseUrl}/mcp`,
    });
    const reply = await call(started.port, "/api/auth/oauth2/token", form.toString());
    expect(reply.status).toBe(400);
    expect(JSON.parse(reply.body)).toMatchObject({ error: "invalid_grant" });
  });

  it("reads no one from a missing, malformed, or altered token, or a session cookie", async () => {
    const started = await startWithApp();
    const { cookie, token } = await connect(started);
    const [header, , signature] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ email: "maya@acme.com" })).toString("base64url");
    for (const authorization of [
      undefined,
      "Bearer",
      "Bearer not-a-token",
      `Basic ${token}`,
      `Bearer ${String(header)}.${forged}.${String(signature)}`,
      `Bearer ${cookie}`,
    ]) {
      expect(await started.signIn.mcpPersonOf(authorization)).toBeUndefined();
    }
  });

  it("sends the app back without a code when the person declines", async () => {
    const started = await startWithApp();
    const cookie = await signInAs(started, "sam@acme.com");
    const allow = next(await call(started.port, authorizePath(started), undefined, { cookie }));
    const declined = await call(
      started.port,
      "/api/auth/oauth2/consent",
      { accept: false, oauth_query: allow.search.slice(1) },
      { cookie },
    );
    expect(next(declined).searchParams.get("error")).toBe("access_denied");
    expect(next(declined).searchParams.has("code")).toBe(false);
  });

  it("lets no one add an app by asking, or a signed-in person add or list apps", async () => {
    const started = await startWithApp();
    const metadata = await call(started.port, "/.well-known/oauth-authorization-server/api/auth");
    expect(JSON.parse(metadata.body)).not.toHaveProperty("registration_endpoint");
    const cookie = await signInAs(started, "sam@acme.com");
    const created = await call(
      started.port,
      "/api/auth/oauth2/create-client",
      { redirect_uris: [CALLBACK], client_name: "Mine" },
      { cookie },
    );
    expect(created.status).toBe(401);
    const listed = await call(started.port, "/api/auth/oauth2/get-clients", undefined, { cookie });
    expect(listed.status).toBe(401);
  });
});
