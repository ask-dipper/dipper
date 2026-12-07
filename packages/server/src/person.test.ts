// Who a request is made as: the picker only when the web server's address is this machine.
import { readFileSync } from "node:fs";
import { RENDER_COOKIE, signRenderToken } from "@dipper/core";
import { describe, expect, it } from "vitest";
import { identify, identifyMcp, sessionOf } from "./person.ts";
import { repoDir, testConfig } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";

const local = testConfig({ webUrl: "http://127.0.0.1:5173" });
const SECRET = "a-secret-with-at-least-thirty-two-characters";
const hosted = testConfig({
  webUrl: "https://acme.dipper.example",
  auth: { secret: SECRET, databaseUrl: "postgres://localhost/test" },
});

const bearer = async (authorization: string | undefined) =>
  Promise.resolve(/^Bearer (.+)$/.exec(authorization ?? "")?.[1]);

/**
 * Sign-in where whoever sends the cookie `session=<email>` is signed in, an app that sends
 * `Bearer <email>` acts as that email, and so does a personal token `Bearer token:<email>`.
 */
const signIn = fakeSignIn({
  methods: ["email"],
  emailOf: async (headers) => Promise.resolve(/session=([^;]+)/.exec(headers.cookie ?? "")?.[1]),
  mcpPersonOf: async (authorization) => {
    const email = await bearer(authorization);
    return email === undefined ? undefined : { email, scope: "read", via: "app" };
  },
  tokenEmailOf: async (authorization) =>
    Promise.resolve(/^Bearer token:(.+)$/.exec(authorization ?? "")?.[1]),
});

describe("identify", () => {
  const picked = { query: { as: "sam@acme.com" }, headers: { cookie: "session=maya@acme.com" } };

  it("takes the picked person over the signed-in one on this machine", async () => {
    await expect(identify(local, signIn)(picked)).resolves.toEqual({
      email: "sam@acme.com",
      via: "picker",
    });
  });

  it("takes only the signed-in person at any other address, whatever ?as says", async () => {
    await expect(identify(hosted, signIn)(picked)).resolves.toEqual({
      email: "maya@acme.com",
      via: "session",
    });
    await expect(identify(hosted, signIn)({ ...picked, headers: {} })).resolves.toBeUndefined();
  });

  it("falls back to the signed-in person when nobody is picked", async () => {
    await expect(identify(local, signIn)({ ...picked, query: {} })).resolves.toEqual({
      email: "maya@acme.com",
      via: "session",
    });
  });

  it("takes a personal token's owner when nobody signed in, never an app's token", async () => {
    const token = (authorization: string) => ({ query: {}, headers: { authorization } });
    await expect(identify(hosted, signIn)(token("Bearer token:sam@acme.com"))).resolves.toEqual({
      email: "sam@acme.com",
      via: "token",
    });
    await expect(identify(hosted, signIn)(token("Bearer maya@acme.com"))).resolves.toBeUndefined();
  });

  it("accepts a valid render cookie authoritatively over ?as and session, and rejects unlisted or bad ones", async () => {
    const scope = { kind: "app" as const, app: "weekly-sales" };
    const valid = signRenderToken(SECRET, { email: "sam@acme.com", scope });
    const unlisted = signRenderToken(SECRET, { email: "eve@acme.com", scope });
    const expired = signRenderToken(SECRET, { email: "sam@acme.com", scope }, () => new Date(0));
    const localWithAuth = testConfig({
      webUrl: "http://127.0.0.1:5173",
      auth: { secret: SECRET, databaseUrl: "postgres://localhost/test" },
    });

    await expect(
      identify(hosted, signIn)({ query: {}, headers: { cookie: `${RENDER_COOKIE}=${valid}` } }),
    ).resolves.toEqual({ email: "sam@acme.com", via: "render", renderScope: scope });

    // A valid render cookie takes precedence over ?as= (e.g. an app input named `as`) and session.
    await expect(
      identify(
        localWithAuth,
        signIn,
      )({
        query: { as: "maya@acme.com" },
        headers: { cookie: `session=maya@acme.com; ${RENDER_COOKIE}=${valid}` },
      }),
    ).resolves.toEqual({ email: "sam@acme.com", via: "render", renderScope: scope });

    await expect(
      identify(hosted, signIn)({ query: {}, headers: { cookie: `${RENDER_COOKIE}=${unlisted}` } }),
    ).resolves.toBeUndefined();
    await expect(
      identify(hosted, signIn)({ query: {}, headers: { cookie: `${RENDER_COOKIE}=${expired}` } }),
    ).resolves.toBeUndefined();
    await expect(
      identify(hosted, signIn)({ query: {}, headers: { cookie: `${RENDER_COOKIE}=bad.token` } }),
    ).resolves.toBeUndefined();
  });
});

describe("identifyMcp", () => {
  const app = { query: {}, headers: { authorization: "Bearer maya@acme.com" } };

  it("takes the person whose token the app sends, never a session or render cookie", async () => {
    await expect(identifyMcp(hosted, signIn)(app)).resolves.toEqual({
      email: "maya@acme.com",
      scope: "read",
      via: "app",
    });
    const cookie = { query: {}, headers: { cookie: "session=maya@acme.com" } };
    await expect(identifyMcp(hosted, signIn)(cookie)).resolves.toBeUndefined();
    const render = signRenderToken(SECRET, {
      email: "sam@acme.com",
      scope: { kind: "app", app: "weekly-sales" },
    });
    await expect(
      identifyMcp(hosted, signIn)({ query: {}, headers: { cookie: `${RENDER_COOKIE}=${render}` } }),
    ).resolves.toBeUndefined();
  });

  it("takes the picked person only on this machine, who changes things as on the page", async () => {
    const picked = { ...app, query: { as: "sam@acme.com" } };
    await expect(identifyMcp(local, signIn)(picked)).resolves.toEqual({
      email: "sam@acme.com",
      scope: "write",
      via: "picker",
    });
    await expect(identifyMcp(hosted, signIn)(picked)).resolves.toEqual({
      email: "maya@acme.com",
      scope: "read",
      via: "app",
    });
  });
});

describe("sessionOf", () => {
  const access = readFileSync(`${repoDir}/access.yaml`, "utf8");
  const maya = { email: "maya@acme.com", name: "Maya Chen", image: "https://example.com/m.png" };
  const facts = { access, picker: false, picked: undefined, methods: ["email" as const] };

  it("tells a signed-in person their name, picture, role, groups, and the admins", () => {
    expect(sessionOf({ ...facts, signedIn: maya })).toEqual({
      current: "maya@acme.com",
      signedIn: true,
      picked: false,
      admin: true,
      name: "Maya Chen",
      image: "https://example.com/m.png",
      role: "editor",
      groups: ["everyone", "finance", "pii"],
      admins: ["maya@acme.com"],
      people: [],
      methods: ["email"],
    });
  });

  it("leaves out a name and picture the sign-in doesn't have", () => {
    const session = sessionOf({ ...facts, signedIn: { email: "sam@acme.com" } });
    expect(session).not.toHaveProperty("name");
    expect(session).not.toHaveProperty("image");
    expect(session).toMatchObject({ role: "viewer", groups: ["everyone", "marketing"] });
  });

  it("describes the picked person with no name or picture, even over someone signed in", () => {
    const picked = { ...facts, picker: true, picked: "sam@acme.com" };
    for (const signedIn of [undefined, maya]) {
      const session = sessionOf({ ...picked, signedIn });
      expect(session).toMatchObject({
        current: "sam@acme.com",
        role: "viewer",
        groups: ["everyone", "marketing"],
        admins: ["maya@acme.com"],
        people: [
          { email: "maya@acme.com", role: "editor", admin: true },
          { email: "sam@acme.com", role: "viewer", admin: false },
          { email: "priya@acme.com", role: "editor", admin: false },
          { email: "dev@acme.com", role: "developer", admin: false },
          { email: "support@dipper.dev", role: "developer", admin: false, support: true },
        ],
      });
      expect(session).not.toHaveProperty("name");
      expect(session).not.toHaveProperty("image");
    }
  });

  it("tells the support account that it is one, and nobody else", () => {
    const support = sessionOf({ ...facts, signedIn: { email: "support@dipper.dev" } });
    expect(support).toMatchObject({ role: "developer", admin: false, support: true });
    expect(sessionOf({ ...facts, signedIn: { email: "dev@acme.com" } })).not.toHaveProperty(
      "support",
    );
  });

  it("tells nobody, or someone access.yaml doesn't list, no role, groups, or admins", () => {
    expect(sessionOf({ ...facts, signedIn: undefined })).toEqual({
      current: null,
      signedIn: false,
      picked: false,
      admin: false,
      role: null,
      groups: [],
      admins: [],
      people: [],
      methods: ["email"],
    });
    const stranger = sessionOf({
      ...facts,
      picker: true,
      picked: "eve@acme.com",
      signedIn: undefined,
    });
    expect(stranger).toMatchObject({ current: "eve@acme.com", role: null, groups: [], admins: [] });
  });
});
