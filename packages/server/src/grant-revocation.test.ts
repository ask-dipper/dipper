// One app giving up its refresh token (RFC 7009) ends that connection's access at once, and
// nothing else: through Better Auth's real sign-in, consent, token and revocation routes.
import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import {
  approve,
  CLIENT_ID,
  connect,
  connectAgain,
  exchangeCode,
  field,
  OTHER_APP,
  refreshToken,
  revokeToken,
  startWithApp,
} from "../test/oauth-harness.ts";
import { call, closeServers, type Started } from "../test/sign-in-harness.ts";

afterEach(() => {
  closeServers();
  setSystemTime();
});

const SAM = { email: "sam@acme.com", scope: "read", via: "app" } as const;

const reads = async (started: Started, token: string) =>
  started.signIn.mcpPersonOf(`Bearer ${token}`);

/** Moves the clock on. */
function later(seconds: number): void {
  setSystemTime(new Date(Date.now() + seconds * 1000));
}

async function refreshed(started: Started, refresh: string, app?: typeof OTHER_APP) {
  const reply = await refreshToken(started, refresh, app);
  expect(reply.status).toBe(200);
  const body: unknown = JSON.parse(reply.body);
  return { token: field(body, "access_token"), refresh: field(body, "refresh_token") };
}

describe("an app's revoked connection", () => {
  it("stops its signed access at once and its refresh token for good", async () => {
    const started = await startWithApp();
    const { token, refresh } = await connect(started);
    expect(await reads(started, token)).toEqual(SAM);

    expect((await revokeToken(started, refresh)).status).toBe(200);

    expect(await reads(started, token)).toBeUndefined();
    const reply = await refreshToken(started, refresh);
    expect(reply.status).toBe(400);
    expect(JSON.parse(reply.body)).toMatchObject({ error: "invalid_grant" });
  });

  it("stops access the app got by refreshing, from before and after", async () => {
    const started = await startWithApp();
    const first = await connect(started);
    later(60);
    const second = await refreshed(started, first.refresh);
    expect(await reads(started, first.token)).toEqual(SAM);
    expect(await reads(started, second.token)).toEqual(SAM);

    expect((await revokeToken(started, second.refresh)).status).toBe(200);

    expect(await reads(started, first.token)).toBeUndefined();
    expect(await reads(started, second.token)).toBeUndefined();
  });

  it("stops access the app narrowed to reading alone when it refreshed", async () => {
    const started = await startWithApp();
    const first = await connect(started, { asked: "read write offline_access" });
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: first.refresh,
      client_id: CLIENT_ID,
      resource: `${started.baseUrl}/mcp`,
      scope: "read",
    });
    const reply = await call(started.port, "/api/auth/oauth2/token", form.toString());
    expect(reply.status).toBe(200);
    const narrowed: unknown = JSON.parse(reply.body);
    expect(field(narrowed, "scope")).toBe("read");
    expect(await reads(started, field(narrowed, "access_token"))).toEqual(SAM);

    await revokeToken(started, field(narrowed, "refresh_token"));

    expect(await reads(started, field(narrowed, "access_token"))).toBeUndefined();
    expect(await reads(started, first.token)).toBeUndefined();
  });

  it("leaves the person signed in to the web app", async () => {
    const started = await startWithApp();
    const { cookie, refresh } = await connect(started);
    await revokeToken(started, refresh);
    const session = await call(started.port, "/api/auth/get-session", undefined, { cookie });
    expect(JSON.parse(session.body)).toMatchObject({ user: { email: "sam@acme.com" } });
  });

  it("leaves another app's connection reading and refreshing", async () => {
    const started = await startWithApp();
    const mine = await connect(started);
    const other = await connect(started, { app: OTHER_APP, cookie: mine.cookie });

    await revokeToken(started, mine.refresh);

    expect(await reads(started, mine.token)).toBeUndefined();
    expect(await reads(started, other.token)).toEqual(SAM);
    later(60);
    const next = await refreshed(started, other.refresh, OTHER_APP);
    expect(await reads(started, next.token)).toEqual(SAM);
  });

  it("leaves the same app's connection on another device reading and refreshing", async () => {
    const started = await startWithApp();
    const laptop = await connect(started);
    const desktop = await connectAgain(started, laptop.cookie);

    await revokeToken(started, laptop.refresh);

    expect(await reads(started, laptop.token)).toBeUndefined();
    expect(await reads(started, desktop.token)).toEqual(SAM);
    later(60);
    const next = await refreshed(started, desktop.refresh);
    expect(await reads(started, next.token)).toEqual(SAM);
    expect(await reads(started, laptop.token)).toBeUndefined();
  });

  it("isn't revived when the person connects the app again, with or without a new consent", async () => {
    const started = await startWithApp();
    const old = await connect(started);
    await revokeToken(started, old.refresh);

    const again = await connectAgain(started, old.cookie);
    expect(await reads(started, again.token)).toEqual(SAM);
    expect(await reads(started, old.token)).toBeUndefined();

    // Asking for more than was allowed brings the consent page back.
    const wider = await connect(started, {
      asked: "read write offline_access",
      cookie: old.cookie,
    });
    expect(await reads(started, wider.token)).toEqual({ ...SAM, scope: "write" });
    expect(await reads(started, old.token)).toBeUndefined();
    expect((await refreshToken(started, old.refresh)).status).toBe(400);
  });
});

describe("a connection nobody revoked", () => {
  it("keeps reading with the token from before a refresh until that token expires", async () => {
    const started = await startWithApp();
    const first = await connect(started);
    later(60);
    const second = await refreshed(started, first.refresh);
    later(60);
    const third = await refreshed(started, second.refresh);
    for (const { token } of [first, second, third]) {
      expect(await reads(started, token)).toEqual(SAM);
    }
  });

  it("reads without a refresh token, when the app asked for none", async () => {
    const started = await startWithApp();
    const { callback } = await approve(started, { asked: "read" });
    const reply = await exchangeCode(started, callback);
    expect(reply.status).toBe(200);
    const body: unknown = JSON.parse(reply.body);
    expect(field(body, "refresh_token")).toBe("");
    expect(await reads(started, field(body, "access_token"))).toEqual(SAM);
  });

  it("ends when a spent refresh token is sent again, as a stolen one would be", async () => {
    const started = await startWithApp();
    const first = await connect(started);
    later(60);
    const second = await refreshed(started, first.refresh);
    // A retry within half a minute gets the same answer again, for an app that lost the reply.
    later(10);
    expect(await refreshed(started, first.refresh)).toEqual(second);
    expect(await reads(started, second.token)).toEqual(SAM);

    later(60);
    expect((await refreshToken(started, first.refresh)).status).toBe(400);

    expect(await reads(started, second.token)).toBeUndefined();
    expect((await refreshToken(started, second.refresh)).status).toBe(400);
  });
});
