// Names, connected apps, and sign-ins, kept by Better Auth in an in-memory SQLite database.
import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import {
  approve,
  authorizePath,
  connect,
  exchangeCode,
  field,
  next,
  refreshToken,
  startWithApp,
} from "../test/oauth-harness.ts";
import { loginCli } from "../test/device-harness.ts";
import { call, closeServers, signInAs, start } from "../test/sign-in-harness.ts";

afterEach(() => {
  closeServers();
  setSystemTime();
});

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

describe("names", () => {
  it("rename the person's account, and nobody without one", async () => {
    const started = await start();
    await signInAs(started, SAM);
    const { accounts } = started.signIn;
    expect(await accounts.profile(SAM)).toEqual({});
    expect(await accounts.rename(SAM, "Sam Rivera")).toBe(true);
    expect(await accounts.profile(SAM)).toEqual({ name: "Sam Rivera" });
    expect(await accounts.rename(MAYA, "Maya")).toBe(false);
    expect(await accounts.profile(MAYA)).toBeUndefined();
  });
});

describe("sign-ins", () => {
  it("list each browser without its token, and end one at once", async () => {
    const started = await start();
    started.listed.add(MAYA);
    const first = await signInAs(started, SAM);
    const second = await signInAs(started, SAM);
    await signInAs(started, MAYA);
    const { accounts, emailOf, sessionIdOf } = started.signIn;
    const mine = await accounts.sessions(SAM);
    expect(mine).toHaveLength(2);
    expect(mine[0]).toMatchObject({ kind: "browser", owner: SAM });
    const token = /session_token=([^.;]+)/u.exec(first)?.[1] ?? "";
    expect(token).not.toBe("");
    expect(JSON.stringify(mine)).not.toContain(token);
    expect(await accounts.sessions()).toHaveLength(3);

    const id = (await sessionIdOf({ cookie: first })) ?? "";
    expect(await accounts.endSession(id, MAYA)).toBeUndefined();
    expect(await accounts.endSession(id, SAM)).toBeDefined();
    expect(await accounts.endSession(id, SAM)).toBeUndefined();
    expect(await emailOf({ cookie: first })).toBeUndefined();
    expect(await emailOf({ cookie: second })).toBe(SAM);
    expect(await accounts.sessions("zoe@acme.com")).toEqual([]);
  });

  it("name a CLI by its computer, say whether it writes, and end it like a browser", async () => {
    const started = await start();
    const cookie = await signInAs(started, SAM);
    const token = await loginCli(started, cookie, { scope: "read", machine: "sams-laptop" });
    const { accounts, cliPersonOf, sessionIdOf } = started.signIn;
    const authorization = `Bearer ${token}`;
    const id = (await sessionIdOf({ authorization })) ?? "";
    const mine = await accounts.sessions(SAM);
    expect(mine).toHaveLength(2);
    expect(JSON.stringify(mine)).not.toContain(token);
    expect(mine.find((session) => session.id === id)).toMatchObject({
      kind: "cli",
      device: "Dipper CLI on sams-laptop",
      write: false,
    });
    expect(await accounts.endSession(id, SAM)).toBeDefined();
    expect(await cliPersonOf(authorization)).toBeUndefined();
    expect(await sessionIdOf({ authorization })).toBeUndefined();
    expect(await started.signIn.emailOf({ cookie })).toBe(SAM);
  });

  it("leave out people access.yaml no longer lists", async () => {
    const started = await start();
    await signInAs(started, SAM);
    started.listed.delete(SAM);
    expect(await started.signIn.accounts.sessions()).toEqual([]);
  });
});

describe("connected apps", () => {
  it("name the app, its website, what it may do, and when it last renewed", async () => {
    const started = await startWithApp();
    await connect(started, { asked: "read write offline_access" });
    const [app, ...more] = await started.signIn.accounts.connections(SAM);
    expect(more).toEqual([]);
    expect(app).toMatchObject({
      app: "Test App",
      site: "app.example",
      owner: SAM,
      scopes: ["read", "write", "offline_access"],
    });
    expect(Date.parse(app?.lastUsedAt ?? "")).toBeGreaterThan(0);
    expect(await started.signIn.accounts.connections("zoe@acme.com")).toEqual([]);
  });

  it("stop every live token and grant when disconnected, but not the person's sign-in", async () => {
    const started = await startWithApp();
    const { signIn } = started;
    const first = await connect(started);
    const second = await connect(started, {
      cookie: first.cookie,
      asked: "read write offline_access",
    });
    const [app] = await signIn.accounts.connections(SAM);
    expect(await signIn.accounts.disconnect(app?.id ?? "", MAYA)).toBeUndefined();
    expect(await signIn.mcpPersonOf(`Bearer ${first.token}`)).toBeDefined();
    expect(await signIn.accounts.disconnect(app?.id ?? "", SAM)).toBeDefined();
    for (const { token, refresh } of [first, second]) {
      expect(await signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
      expect((await refreshToken(started, refresh)).status).toBe(400);
    }
    expect(await signIn.accounts.connections(SAM)).toEqual([]);
    expect(await signIn.emailOf({ cookie: first.cookie })).toBe(SAM);
    // It has to ask again.
    const again = await call(started.port, authorizePath(started), undefined, {
      cookie: first.cookie,
    });
    expect(next(again).pathname).toBe("/connect/allow");
  });

  it("end every approval of the app, even two made at the same moment", async () => {
    const started = await startWithApp();
    const { token } = await connect(started);
    const { accounts, mcpPersonOf } = started.signIn;
    const [app] = await accounts.connections(SAM);
    started.database.exec(
      `INSERT INTO "oauthConsent" ("id", "clientId", "userId", "scopes", "createdAt", "updatedAt")
       SELECT 'twin', "clientId", "userId", "scopes", "createdAt", "updatedAt" FROM "oauthConsent"`,
    );
    expect(await accounts.disconnect(app?.id ?? "", SAM)).toBeDefined();
    expect(await accounts.connections(SAM)).toEqual([]);
    expect(await mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
  });

  it("stop a token with no refresh grant too, even after the app is allowed again", async () => {
    setSystemTime(Date.now());
    const started = await startWithApp();
    const { signIn } = started;
    const { cookie, callback } = await approve(started, { asked: "read" });
    const reply = await exchangeCode(started, callback);
    const token = field(JSON.parse(reply.body), "access_token");
    expect(await signIn.mcpPersonOf(`Bearer ${token}`)).toMatchObject({ email: SAM });
    const [app] = await signIn.accounts.connections(SAM);
    expect(app?.lastUsedAt).toBeNull();
    await signIn.accounts.disconnect(app?.id ?? "");
    expect(await signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();

    setSystemTime(Date.now() + 5000);
    const current = await connect(started, { cookie, asked: "read offline_access" });
    expect(await signIn.mcpPersonOf(`Bearer ${current.token}`)).toMatchObject({ email: SAM });
    expect(await signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
  });
});

it("turns off Better Auth's own routes for what the commands do", async () => {
  const started = await start();
  const cookie = await signInAs(started, SAM);
  const routes: [string, unknown?][] = [
    ["/update-user", { name: "Eve" }],
    ["/list-sessions"],
    ["/revoke-sessions", {}],
    ["/oauth2/get-consents"],
    ["/oauth2/delete-consent", { id: "c1" }],
  ];
  for (const [path, body] of routes) {
    expect((await call(started.port, `/api/auth${path}`, body, { cookie })).status).toBe(404);
  }
  expect(await started.signIn.accounts.sessions(SAM)).toHaveLength(1);
});
