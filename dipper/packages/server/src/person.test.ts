// Who a request is made as: the picker only when the web server's address is this machine.
import { readFileSync } from "node:fs";
import {
  contextFor,
  RENDER_COOKIE,
  runCommand,
  signOperatorToken,
  signRenderToken,
  Whoami,
} from "@dipper/core";
import { afterEach, describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { identify, identifyMcp, sessionOf } from "./person.ts";
import { call } from "../test/http-harness.ts";
import { closeServers, repoDir, startTestServer, testConfig } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";

const local = testConfig({ webUrl: "http://127.0.0.1:5173" });
const SECRET = "a-secret-with-at-least-thirty-two-characters";
const hosted = testConfig({
  webUrl: "https://acme.dipper.example",
  auth: { secret: SECRET },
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
  cliPersonOf: async (authorization) => {
    const email = /^Bearer cli:(.+)$/.exec(authorization ?? "")?.[1];
    return Promise.resolve(email === undefined ? undefined : { email, scope: "read" });
  },
  tokenEmailOf: async (authorization) =>
    Promise.resolve(/^Bearer token:(.+)$/.exec(authorization ?? "")?.[1]),
});

/** A request from the headless browser that draws a page, with this render token. */
const drawing = (token: string) => ({
  query: {},
  headers: { cookie: `${RENDER_COOKIE}=${token}` },
});

describe("identify", () => {
  const picked = { query: { as: "sam@acme.com" }, headers: { cookie: "session=maya@acme.com" } };

  it("takes the picked person over the signed-in one on this machine", async () => {
    expect(await identify(local, signIn)(picked)).toEqual({
      email: "sam@acme.com",
      via: "picker",
    });
  });

  it("takes only the signed-in person at any other address, whatever ?as says", async () => {
    expect(await identify(hosted, signIn)(picked)).toEqual({
      email: "maya@acme.com",
      via: "session",
    });
    expect(await identify(hosted, signIn)({ ...picked, headers: {} })).toBeUndefined();
  });

  it("falls back to the signed-in person when nobody is picked", async () => {
    expect(await identify(local, signIn)({ ...picked, query: {} })).toEqual({
      email: "maya@acme.com",
      via: "session",
    });
  });

  it("takes a personal token's owner when nobody signed in, never an app's token", async () => {
    const token = (authorization: string) => ({ query: {}, headers: { authorization } });
    expect(await identify(hosted, signIn)(token("Bearer token:sam@acme.com"))).toEqual({
      email: "sam@acme.com",
      via: "token",
    });
    expect(await identify(hosted, signIn)(token("Bearer maya@acme.com"))).toBeUndefined();
  });

  it("takes a CLI's credential ahead of a cookie, and says which kind it is", async () => {
    const headers = (token: string) => ({
      query: {},
      headers: { authorization: `Bearer ${token}`, cookie: "session=maya@acme.com" },
    });
    expect(await identify(hosted, signIn)(headers("cli:sam@acme.com"))).toEqual({
      email: "sam@acme.com",
      via: "signin",
      scope: "read",
    });
    expect(
      await identify(hosted, signIn)(headers(signOperatorToken(SECRET, "sam@acme.com"))),
    ).toEqual({ email: "sam@acme.com", via: "operator" });
    // One signed with another secret, or where nobody signs in, names nobody.
    const forged = headers(signOperatorToken(`${SECRET}-other`, "sam@acme.com"));
    expect(await identify(hosted, signIn)(forged)).toMatchObject({ email: "maya@acme.com" });
    expect(await identify(local, undefined)(forged)).toBeUndefined();
  });

  it("keeps the signed answer and conversation together on a render request", async () => {
    const scope = { kind: "answer" as const, conversation: "weekly-review", callId: "a1" };
    const claims = { email: "sam@acme.com", scope };
    const person = await identify(hosted, signIn)(drawing(signRenderToken(SECRET, claims)));
    expect(person).toEqual({ via: "render", ...claims });
  });

  it("accepts a valid render cookie authoritatively over ?as and session, and rejects unlisted or bad ones", async () => {
    const scope = { kind: "app" as const, app: "weekly-sales" };
    const valid = signRenderToken(SECRET, { email: "sam@acme.com", scope });
    const unlisted = signRenderToken(SECRET, { email: "eve@acme.com", scope });
    const expired = signRenderToken(SECRET, { email: "sam@acme.com", scope }, () => new Date(0));
    const localWithAuth = testConfig({
      webUrl: "http://127.0.0.1:5173",
      auth: { secret: SECRET },
    });

    expect(await identify(hosted, signIn)(drawing(valid))).toEqual({
      email: "sam@acme.com",
      via: "render",
      scope,
    });

    // A valid render cookie takes precedence over ?as= (e.g. an app input named `as`) and session.
    expect(
      await identify(
        localWithAuth,
        signIn,
      )({
        query: { as: "maya@acme.com" },
        headers: { cookie: `session=maya@acme.com; ${RENDER_COOKIE}=${valid}` },
      }),
    ).toEqual({ email: "sam@acme.com", via: "render", scope });

    for (const token of [unlisted, expired, "bad.token"]) {
      expect(await identify(hosted, signIn)(drawing(token))).toBeUndefined();
    }
  });
});

describe("identifyMcp", () => {
  const app = { query: {}, headers: { authorization: "Bearer maya@acme.com" } };

  it("takes the person whose token the app sends, never a session or render cookie", async () => {
    expect(await identifyMcp(hosted, signIn)(app)).toEqual({
      email: "maya@acme.com",
      scope: "read",
      via: "app",
    });
    const cookie = { query: {}, headers: { cookie: "session=maya@acme.com" } };
    expect(await identifyMcp(hosted, signIn)(cookie)).toBeUndefined();
    const render = signRenderToken(SECRET, {
      email: "sam@acme.com",
      scope: { kind: "app", app: "weekly-sales" },
    });
    expect(await identifyMcp(hosted, signIn)(drawing(render))).toBeUndefined();
  });

  it("takes the picked person only on this machine, who changes things as on the page", async () => {
    const picked = { ...app, query: { as: "sam@acme.com" } };
    expect(await identifyMcp(local, signIn)(picked)).toEqual({
      email: "sam@acme.com",
      scope: "write",
      via: "picker",
    });
    expect(await identifyMcp(hosted, signIn)(picked)).toEqual({
      email: "maya@acme.com",
      scope: "read",
      via: "app",
    });
  });
});

describe("sessionOf", () => {
  const access = readFileSync(`${repoDir}/access.yaml`, "utf8");
  const whoIs = async (email: string, name?: string): Promise<Whoami> => {
    const profile = { name: "Maya Chen", image: "https://example.com/m.png" };
    const surface = { name: "web", via: "session" } as const;
    const accounts = {
      ...signIn.accounts,
      profile: async () => Promise.resolve(name === undefined ? undefined : { ...profile, name }),
    };
    const context = await contextFor(hosted, email, surface, { accounts });
    const reply = await runCommand("whoami", {}, context);
    return Value.Parse(Whoami, reply.ok ? reply.result : undefined);
  };
  const facts = {
    access,
    picker: false,
    picked: undefined,
    signedIn: undefined,
    who: undefined,
    methods: ["email" as const],
  };

  it("tells a signed-in person their name, picture, role, groups, and the admins", async () => {
    const who = await whoIs("maya@acme.com", "Maya Chen");
    expect(sessionOf({ ...facts, signedIn: "maya@acme.com", who })).toEqual({
      current: "maya@acme.com",
      signedIn: true,
      picked: false,
      admin: true,
      name: "Maya Chen",
      image: "https://example.com/m.png",
      role: "editor",
      fluency: "plain",
      groups: ["everyone", "finance", "pii"],
      admins: ["maya@acme.com"],
      people: [],
      methods: ["email"],
    });
  });

  it("leaves out a name and picture the sign-in doesn't have", async () => {
    const who = await whoIs("sam@acme.com");
    const session = sessionOf({ ...facts, signedIn: "sam@acme.com", who });
    expect(session).not.toHaveProperty("name");
    expect(session).not.toHaveProperty("image");
    expect(session).toMatchObject({ role: "viewer", groups: ["everyone", "marketing"] });
  });

  it("describes the picked person with no name or picture, even over someone signed in", async () => {
    const who = await whoIs("sam@acme.com", "Sam");
    for (const signedIn of [undefined, "maya@acme.com"]) {
      const session = sessionOf({ ...facts, picker: true, picked: "sam@acme.com", signedIn, who });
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

  it("tells the support account that it is one, and nobody else", async () => {
    const support = await whoIs("Support@dipper.dev");
    expect(sessionOf({ ...facts, signedIn: "Support@dipper.dev", who: support })).toMatchObject({
      role: "developer",
      admin: false,
      support: true,
    });
    const dev = await whoIs("dev@acme.com");
    expect(sessionOf({ ...facts, signedIn: "dev@acme.com", who: dev })).not.toHaveProperty(
      "support",
    );
  });

  it("uses the picked person's support flag even when an admin signed in", async () => {
    const session = sessionOf({
      ...facts,
      picker: true,
      picked: "support@dipper.dev",
      signedIn: "maya@acme.com",
      who: await whoIs("support@dipper.dev"),
    });
    expect(session).toMatchObject({ admin: false, support: true });
    expect(session.people.find(({ email }) => email === "maya@acme.com")).not.toHaveProperty(
      "support",
    );
  });

  it("tells nobody, or someone access.yaml doesn't list, no role, groups, or admins", () => {
    expect(sessionOf(facts)).toEqual({
      current: null,
      signedIn: false,
      picked: false,
      admin: false,
      role: null,
      fluency: "plain",
      groups: [],
      admins: [],
      people: [],
      methods: ["email"],
    });
    const stranger = sessionOf({ ...facts, picker: true, picked: "eve@acme.com" });
    expect(stranger).toMatchObject({ current: "eve@acme.com", role: null, groups: [], admins: [] });
  });
});

describe("/api/session", () => {
  afterEach(closeServers);

  it("answers from whoami for someone listed, and with no access for someone who isn't", async () => {
    const { port } = await startTestServer();
    const sessionFor = async (email: string): Promise<unknown> =>
      JSON.parse((await call(port, `/api/session?as=${email}`)).body);
    expect(await sessionFor("sam@acme.com")).toMatchObject({
      current: "sam@acme.com",
      picked: true,
      role: "viewer",
      admins: ["maya@acme.com"],
    });
    expect(await sessionFor("eve@acme.com")).toMatchObject({ current: "eve@acme.com", role: null });
  });

  it("says how technical the person wants the words, once they pick a level", async () => {
    const { port } = await startTestServer();
    const levelOf = async (email: string): Promise<unknown> =>
      JSON.parse((await call(port, `/api/session?as=${email}`)).body);
    expect(await levelOf("sam@acme.com")).toMatchObject({ fluency: "plain" });
    expect(await levelOf("dev@acme.com")).toMatchObject({ fluency: "engineer" });
    await call(port, "/api/commands/person.fluency.set?as=sam@acme.com", {
      method: "POST",
      body: JSON.stringify({ fluency: "technical" }),
    });
    expect(await levelOf("sam@acme.com")).toMatchObject({ fluency: "technical" });
  });
});
