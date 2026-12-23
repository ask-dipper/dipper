// `dipper login` against a hosted web server: who can allow a CLI, what its credential reaches,
// what it never reaches, and that no other credential of Dipper's can stand in for it.
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  fixtureRepo,
  pagesUrlOf,
  RENDER_COOKIE,
  signOperatorToken,
  signRenderToken,
  verifyOperatorToken,
} from "@dipper/core";
import { afterEach, describe, expect, it } from "bun:test";
import {
  answerCode,
  askForCode,
  codesFor,
  collect,
  loginCli,
  openRequest,
} from "../test/device-harness.ts";
import type { Reply } from "../test/http-harness.ts";
import { connect, field, startWithApp } from "../test/oauth-harness.ts";
import { closeServers, repoDir, startTestServer, testConfig } from "../test/server-harness.ts";
import {
  behindProxy,
  call,
  closeServers as closeSignIns,
  signInAs,
  type Started,
} from "../test/sign-in-harness.ts";
import { listedIn } from "./sign-in.ts";

afterEach(async () => {
  await closeServers();
  closeSignIns();
});

const SAM = "sam@acme.com";
const DEV = "dev@acme.com";
const ORIGIN = "https://acme.askdipper.com";

interface Hosted extends Started {
  readonly secret: string;
}

/** A hosted workspace: no picker, and real sign-in under the config's own secret. */
async function host(dir = repoDir): Promise<Hosted> {
  const secret = randomUUID();
  const auth = { secret, databaseUrl: "postgres://localhost/test" };
  const config = testConfig({ publicUrl: ORIGIN, repoDir: dir, auth });
  const signIn = await startWithApp({
    secret,
    baseUrl: pagesUrlOf(config) ?? "",
    isListed: listedIn(dir),
  });
  const { port } = await startTestServer({ signIn: signIn.signIn }, config);
  behindProxy(port, ORIGIN);
  return { ...signIn, port, secret };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Runs a command the way the CLI does. */
async function run(
  site: Hosted,
  name: string,
  headers: Record<string, string>,
  input: object = {},
): Promise<Reply> {
  const cli = { origin: "", "x-dipper-client": "cli", ...headers };
  return call(site.port, `/api/commands/${name}`, input, cli);
}

async function mcp(site: Hosted, token: string, name: string, command: string, input = {}) {
  const params = { name, arguments: { command, input } };
  const headers = {
    ...bearer(token),
    origin: "",
    accept: "application/json, text/event-stream",
  };
  return call(site.port, "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params }, headers);
}

describe("allowing a CLI", () => {
  it("shows the person who opened it what it asks for, and signs the CLI in once", async () => {
    const site = await host();
    const cookie = await signInAs(site, SAM);
    const { device, user } = await codesFor(site, { scope: "read", machine: "sams-laptop" });
    expect(JSON.parse((await collect(site, device)).body)).toMatchObject({
      error: "authorization_pending",
    });
    // Without a session the request says nothing about itself.
    const stranger = await openRequest(site, user, "");
    expect(stranger.body).not.toContain("sams-laptop");
    expect(JSON.parse((await openRequest(site, user, cookie)).body)).toMatchObject({
      status: "pending",
      scope: "read machine:sams-laptop",
    });
    expect((await answerCode(site, user, "approve", { cookie })).status).toBe(200);
    // Better Auth asks a CLI to wait 5 seconds between tries.
    site.database.exec(`UPDATE "deviceCode" SET "lastPolledAt" = NULL`);
    const reply = await collect(site, device);
    expect(reply.status).toBe(200);
    const token = field(JSON.parse(reply.body), "access_token");
    expect(await site.signIn.cliPersonOf(`Bearer ${token}`)).toEqual({ email: SAM, scope: "read" });
    expect((await collect(site, device)).status).toBe(400);
    const kept = site.database.prepare(`SELECT "cliMachine" FROM "session" WHERE "token" = ?`);
    expect(kept.get(token)).toEqual({ cliMachine: "sams-laptop" });
  });

  it("refuses the CLI the person turned down", async () => {
    const site = await host();
    const cookie = await signInAs(site, SAM);
    const { device, user } = await codesFor(site);
    await openRequest(site, user, cookie);
    expect((await answerCode(site, user, "deny", { cookie })).status).toBe(200);
    expect(JSON.parse((await collect(site, device)).body)).toMatchObject({
      error: "access_denied",
    });
  });

  it("takes only Dipper's CLI, a scope it writes, and no person named in advance", async () => {
    const site = await host();
    for (const body of [
      { client_id: "another-app" },
      { scope: "admin" },
      { scope: "" },
      { user_id: "someone" },
    ]) {
      expect((await askForCode(site, body)).status).toBe(400);
    }
  });

  it("needs a browser session and a page of Dipper's own, never a CLI's credential", async () => {
    const site = await host();
    const cookie = await signInAs(site, SAM);
    const token = await loginCli(site, cookie);
    const { device, user } = await codesFor(site);
    await openRequest(site, user, cookie);
    const refused: [number, Record<string, string>][] = [
      [401, {}],
      [401, bearer(token)],
      [401, { cookie: `__Secure-better-auth.session_token=${token}` }],
      [403, { cookie, origin: "https://elsewhere.example" }],
      [403, { cookie, origin: "" }],
    ];
    for (const [status, headers] of refused) {
      expect((await answerCode(site, user, "approve", headers)).status).toBe(status);
    }
    expect(JSON.parse((await collect(site, device)).body)).toMatchObject({
      error: "authorization_pending",
    });
  });

  it("can't be done by another person than the one who opened the request", async () => {
    const site = await host();
    const { user } = await codesFor(site);
    await openRequest(site, user, await signInAs(site, SAM));
    const cookie = await signInAs(site, DEV);
    expect((await openRequest(site, user, cookie)).body).not.toContain("sams-laptop");
    expect((await answerCode(site, user, "approve", { cookie })).status).toBe(403);
  });

  it("is limited for each address", async () => {
    const site = await host();
    const answers: number[] = [];
    for (let asked = 0; asked < 11; asked += 1) {
      answers.push((await askForCode(site)).status);
    }
    expect(answers.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 200));
    expect(answers[10]).toBe(429);
  });
});

describe("a CLI's credential", () => {
  it("runs commands as the person on the CLI's surface, and nothing it may not", async () => {
    const site = await host();
    const token = await loginCli(site, await signInAs(site, DEV));
    expect(JSON.parse((await run(site, "app.list", bearer(token))).body)).toMatchObject({
      ok: true,
    });
    const made = await run(site, "token.create", bearer(token), { name: "Script", days: 7 });
    expect(JSON.parse(made.body)).toMatchObject({ ok: true, result: { owner: DEV } });
    const people = await run(site, "access.list", bearer(token));
    expect(JSON.parse(people.body)).toMatchObject({ ok: true, result: { invites: false } });
    expect(people.body).toContain('"signedIn":true');
    expect((await call(site.port, "/api/downloads/dataset", {}, bearer(token))).status).toBe(200);
    expect(
      (await call(site.port, "/api/chat/conversations", undefined, bearer(token))).status,
    ).toBe(403);
  });

  it("only reads after dipper login --read-only, whatever the CLI claims", async () => {
    const site = await host();
    const cookie = await signInAs(site, DEV);
    const token = await loginCli(site, cookie, { scope: "read" });
    const headers = { ...bearer(token), "x-dipper-scope": "write" };
    expect(JSON.parse((await run(site, "app.list", headers)).body)).toMatchObject({ ok: true });
    const denied = { ok: false, error: { code: "forbidden" } };
    for (const [name, input] of [
      ["app.set", { app: "weekly-sales", title: "Renamed" }],
      ["token.create", { name: "Script", days: 7 }],
      ["token.list", {}],
      ["access.edit", { ops: [] }],
    ] as const) {
      expect(JSON.parse((await run(site, name, headers, input)).body)).toMatchObject(denied);
    }
  });

  it("is no session to Better Auth, so it can't allow an app, a CLI, or more for itself", async () => {
    const site = await host();
    const token = await loginCli(site, await signInAs(site, DEV), { scope: "read" });
    const send = async (path: string, body?: object) =>
      call(site.port, `/api/auth/${path}`, body, bearer(token));
    expect(JSON.parse((await send("get-session")).body)).toBeNull();
    const { user } = await codesFor(site);
    expect((await send("device/approve", { userCode: user })).status).toBe(401);
    expect((await send("update-user", { name: "Someone" })).status).toBe(401);
    expect((await send("update-session", { cliScope: "write" })).status).toBe(401);
    expect((await send("oauth2/consent", { accept: true })).status).toBeGreaterThanOrEqual(400);
    expect((await send("revoke-sessions", {})).status).toBe(401);
    expect((await send("list-sessions")).status).toBe(404);
    expect((await send("api-key/create", { name: "x" })).status).toBe(404);
    expect(await site.signIn.profileOf(bearer(token))).toBeUndefined();
    expect(await site.signIn.cliPersonOf(`Bearer ${token}`)).toMatchObject({ scope: "read" });
  });

  it("can't be raised by the person's own browser either", async () => {
    const site = await host();
    const cookie = await signInAs(site, DEV);
    const token = await loginCli(site, cookie, { scope: "read" });
    const raised = await call(
      site.port,
      "/api/auth/update-session",
      { cliScope: "write" },
      { cookie },
    );
    expect(raised.status).toBe(400);
    expect(await site.signIn.cliPersonOf(`Bearer ${token}`)).toMatchObject({ scope: "read" });
  });

  it("reaches /mcp as the person, developers with the developer profile, by its scope", async () => {
    const site = await host();
    const dev = await signInAs(site, DEV);
    const writes = await loginCli(site, dev);
    const reads = await loginCli(site, dev, { scope: "read" });
    const sam = await loginCli(site, await signInAs(site, SAM));
    expect((await mcp(site, writes, "run_read_command", "access.list")).body).toContain(SAM);
    expect((await mcp(site, reads, "run_read_command", "access.list")).body).toContain(SAM);
    const input = { app: "nope", title: "x" };
    expect((await mcp(site, writes, "run_write_command", "app.set", input)).body).not.toContain(
      "only reads",
    );
    expect((await mcp(site, reads, "run_write_command", "app.set", input)).body).toContain(
      "Tool run_write_command not found",
    );
    expect((await mcp(site, reads, "run_read_command", "app.set", input)).body).toContain(
      "isError",
    );
    expect((await mcp(site, sam, "run_read_command", "access.list")).body).toContain(
      "no command named access.list",
    );
  });

  it("ends with dipper logout", async () => {
    const site = await host();
    const cookie = await signInAs(site, SAM);
    const token = await loginCli(site, cookie);
    const out = await call(site.port, "/api/auth/sign-out", {}, { ...bearer(token), origin: "" });
    expect(out.status).toBe(200);
    expect((await run(site, "app.list", bearer(token))).status).toBe(401);
    expect(await site.signIn.emailOf({ cookie })).toBe(SAM);
  });

  it("lasts a week from its last use", async () => {
    const site = await host();
    const token = await loginCli(site, await signInAs(site, SAM));
    const setEnd = (at: number) =>
      site.database
        .prepare(`UPDATE "session" SET "expiresAt" = ? WHERE "token" = ?`)
        .run(new Date(at).toISOString(), token);
    setEnd(Date.now() + 60_000);
    expect(await site.signIn.cliPersonOf(`Bearer ${token}`)).toMatchObject({ email: SAM });
    const row = site.database
      .prepare(`SELECT "expiresAt" FROM "session" WHERE "token" = ?`)
      .get(token);
    const left = Date.parse(String(row?.["expiresAt"])) - Date.now();
    expect(left).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    setEnd(Date.now() - 1000);
    expect(await site.signIn.cliPersonOf(`Bearer ${token}`)).toBeUndefined();
  });
});

describe("taking someone off access.yaml", () => {
  it("ends their CLI sign-ins, also ones not collected yet, even once they are back", async () => {
    const dir = await fixtureRepo();
    const site = await host(dir);
    const cookie = await signInAs(site, SAM);
    const token = await loginCli(site, cookie);
    const { device, user } = await codesFor(site);
    await openRequest(site, user, cookie);
    await answerCode(site, user, "approve", { cookie });

    // An operator's CLI on the server's own machine makes the change.
    const operator = bearer(signOperatorToken(site.secret, "maya@acme.com"));
    const op = { op: "person.remove", email: SAM };
    const file = join(dir, "access.yaml");
    const before = await readFile(file, "utf8");
    const edited = await run(site, "access.edit", operator, { ops: [op] });
    expect(JSON.parse(edited.body)).toMatchObject({ ok: true });
    await writeFile(file, before);

    expect((await run(site, "app.list", bearer(token))).status).toBe(401);
    expect((await collect(site, device)).status).toBe(400);
    expect(await site.signIn.emailOf({ cookie })).toBeUndefined();
  });

  it("stops them allowing a CLI with a browser still open", async () => {
    const dir = await fixtureRepo();
    const site = await host(dir);
    const cookie = await signInAs(site, SAM);
    const { device, user } = await codesFor(site);
    await openRequest(site, user, cookie);
    const file = join(dir, "access.yaml");
    const text = await readFile(file, "utf8");
    const without = text
      .split("\n")
      .filter((line) => !line.includes(SAM))
      .join("\n");
    await writeFile(file, without);
    expect((await answerCode(site, user, "approve", { cookie })).status).toBe(403);
    // One allowed a moment before gives the CLI nothing either.
    site.database.exec(`UPDATE "deviceCode" SET "status" = 'approved'`);
    expect(JSON.parse((await collect(site, device)).body)).toMatchObject({
      error: "access_denied",
    });
    const left = site.database.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "cliScope" IS NOT NULL`,
    );
    expect(left.get()).toEqual({ n: 0 });
  });
});

describe("each credential", () => {
  it("works only as itself", async () => {
    const site = await host();
    const { token: app, cookie } = await connect(site);
    const cli = await loginCli(site, cookie);
    const personal = (await site.signIn.tokens.create(SAM, "Script", 7)).token;
    const operator = signOperatorToken(site.secret, SAM);
    const render = signRenderToken(site.secret, {
      email: SAM,
      scope: { kind: "app", app: "weekly-sales" },
    });
    const browser = String(
      site.database.prepare(`SELECT "token" FROM "session" WHERE "cliScope" IS NULL`).get()?.[
        "token"
      ],
    );
    await call(site.port, "/api/auth/sign-in/magic-link", { email: SAM, callbackURL: "/" });
    const link = new URL(site.sent.get(SAM) ?? "").searchParams.get("token") ?? "";

    // As a bearer credential for a command: an app's token is for /mcp alone.
    const command = async (token: string) =>
      (await run(site, "calendar.get", bearer(token))).status;
    for (const token of [cli, personal, operator]) {
      expect(await command(token)).toBe(200);
    }
    for (const token of [app, render, browser, link]) {
      expect(await command(token)).toBe(401);
    }
    // For /mcp: the operator credential is for this machine's CLI alone.
    const onMcp = async (token: string) =>
      (await mcp(site, token, "run_read_command", "calendar.get")).status;
    for (const token of [cli, personal, app]) {
      expect(await onMcp(token)).toBe(200);
    }
    for (const token of [operator, render, browser, link]) {
      expect(await onMcp(token)).toBe(401);
    }
    // As a render cookie, and as a personal token.
    for (const token of [cli, personal, operator, app, link]) {
      const sent = { cookie: `${RENDER_COOKIE}=${token}` };
      expect((await run(site, "calendar.get", sent)).status).toBe(401);
    }
    for (const token of [cli, operator, app, render, link]) {
      expect(await site.signIn.tokenEmailOf(`Bearer ${token}`)).toBeUndefined();
      expect(token === operator).toBe(verifyOperatorToken(site.secret, token) !== undefined);
      expect(token === cli).toBe((await site.signIn.cliPersonOf(`Bearer ${token}`)) !== undefined);
    }
  });

  it("an operator's names someone access.yaml lists, for a minute, and writes as them", async () => {
    const site = await host();
    const as = async (email: string, now?: () => Date) =>
      run(site, "token.create", bearer(signOperatorToken(site.secret, email, now)), {
        name: "Script",
        days: 7,
      });
    // Sam has never signed in, so there is no account to keep a token on.
    expect(JSON.parse((await as(SAM)).body)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    await signInAs(site, SAM);
    expect(JSON.parse((await as(SAM)).body)).toMatchObject({ ok: true });
    expect(JSON.parse((await as("eve@acme.com")).body)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect((await as(SAM, () => new Date(Date.now() - 61_000))).status).toBe(401);
  });
});
