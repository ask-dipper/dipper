// An MCP client signing in as a person, through Better Auth's OAuth provider, from the request that
// starts it to the token /mcp reads. The app's client file is served without the network.
import { setTimeout as delay } from "node:timers/promises";
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { afterEach, describe, expect, it, vi, setSystemTime } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { tokenReader } from "./oauth.ts";
import {
  approve,
  authorizePath,
  CALLBACK,
  CLIENT_ID,
  connect,
  exchangeCode,
  field,
  next,
  refreshToken,
  revoke,
  startWithApp,
} from "../test/oauth-harness.ts";
import { call, closeServers, signInAs } from "../test/sign-in-harness.ts";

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

it("revoking one refresh grant also stops its unexpired MCP access, not the person's session", async () => {
  const started = await startWithApp();
  const { token, refresh, cookie } = await connect(started);
  const other = await connect(started, { cookie, asked: "read write offline_access" });
  expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toMatchObject({ scope: "read" });
  const result = await revoke(started, refresh);
  expect(result.status).toBe(200);
  expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
  expect(await started.signIn.emailOf({ cookie })).toBe("sam@acme.com");
  expect(await started.signIn.mcpPersonOf(`Bearer ${other.token}`)).toMatchObject({
    scope: "write",
  });
  const refused = await refreshToken(started, refresh);
  expect(refused.status).toBe(400);
  expect(JSON.parse(refused.body)).toMatchObject({ error: "invalid_grant" });
  expect(await started.signIn.mcpPersonOf(`Bearer ${other.token}`)).toMatchObject({
    scope: "write",
  });
  const later = await connect(started, { cookie, asked: "read write developer offline_access" });
  expect(await started.signIn.mcpPersonOf(`Bearer ${later.token}`)).toMatchObject({
    profile: "developer",
  });
  expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
});

it("a repeated revoke and old refresh attempts after rotation leave the other grant usable", async () => {
  const started = await startWithApp();
  const first = await connect(started);
  const rotation = await refreshToken(started, first.refresh);
  const current = field(JSON.parse(rotation.body), "refresh_token");
  expect(current).not.toBe("");
  const other = await connect(started, {
    cookie: first.cookie,
    asked: "read write offline_access",
  });
  expect((await revoke(started, current)).status).toBe(200);
  // Better Auth treats the retired token like any unknown token, not as a replay.
  const repeated = await revoke(started, current);
  expect(repeated.status).toBe(400);
  expect(JSON.parse(repeated.body)).toMatchObject({
    error: "invalid_request",
    error_description: "token not found",
  });
  for (const value of [first.refresh, current]) {
    expect((await refreshToken(started, value)).status).toBe(400);
  }
  expect((await refreshToken(started, other.refresh)).status).toBe(200);
  expect(await started.signIn.mcpPersonOf(`Bearer ${other.token}`)).toMatchObject({
    scope: "write",
  });
});

it("rechecks a grant between rotation writes without trusting a rotated row alone", async () => {
  const { signIn, database, ...site } = await startWithApp();
  const { token, refresh } = await connect(site);
  const bearer = `Bearer ${token}`;
  expect((await refreshToken(site, refresh)).status).toBe(200);
  // Recreate the gap after Better Auth retires the old row and before it inserts its successor.
  database.exec(`
    CREATE TEMP TABLE successor AS SELECT * FROM oauthRefreshToken WHERE revoked IS NULL;
    DELETE FROM oauthRefreshToken WHERE revoked IS NULL;
  `);
  expect(await signIn.mcpPersonOf(bearer)).toBeUndefined();
  const reading = signIn.mcpPersonOf(bearer);
  await delay(5);
  database.exec("INSERT INTO oauthRefreshToken SELECT * FROM successor");
  expect(await reading).toMatchObject({ scope: "read" });
});

it("accepts a read-only code exchange that never asked for a refresh grant", async () => {
  const started = await startWithApp();
  const { callback } = await approve(started, { asked: "read" });
  const result = await exchangeCode(started, callback);
  const reply: unknown = JSON.parse(result.body);
  expect(field(reply, "refresh_token")).toBe("");
  const token = field(reply, "access_token");
  expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toMatchObject({ scope: "read" });
});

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
    const reply = await refreshToken(started, refresh);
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
    const reply = await refreshToken(started, refresh);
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
