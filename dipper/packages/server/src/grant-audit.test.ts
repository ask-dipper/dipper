// What the action audit records when someone allows or ends an app's or a CLI's access through
// Better Auth's own routes, and that nothing is allowed without a record.
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { setTimeout as delay } from "node:timers/promises";
import { memoryAudit, type AuditStore } from "@dipper/core";
import { answerCode, codesFor, collect, loginCli, openRequest } from "../test/device-harness.ts";
import {
  approve,
  authorizePath,
  CLIENT_ID,
  connect,
  field,
  next,
  refreshToken,
  startWithApp,
} from "../test/oauth-harness.ts";
import { call, closeServers, signInAs, type Started } from "../test/sign-in-harness.ts";
import { grantAudit } from "./grant-audit.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const CAUSE = "private database cause";

const printed: string[] = [];
const spies: { mockRestore: () => void }[] = [];

beforeEach(() => {
  printed.length = 0;
  for (const stream of [process.stdout, process.stderr]) {
    spies.push(
      spyOn(stream, "write").mockImplementation((text: unknown) => {
        printed.push(String(text));
        return true;
      }),
    );
  }
  for (const method of ["log", "info", "warn", "error"] as const) {
    spies.push(
      spyOn(console, method).mockImplementation((...parts: unknown[]) => {
        printed.push(parts.map((part) => Bun.inspect(part)).join(" "));
      }),
    );
  }
});

afterEach(() => {
  closeServers();
  for (const spy of spies.splice(0)) {
    spy.mockRestore();
  }
});

/** An audit store that a test can take down, whole or only for outcomes. */
function breakable() {
  const kept = memoryAudit();
  const down = { authorize: false, finish: false };
  const audit: AuditStore = {
    ...kept,
    authorize: async (action) =>
      down.authorize ? Promise.reject(new Error(CAUSE)) : kept.authorize(action),
    finish: async (...outcome) =>
      down.finish ? Promise.reject(new Error(CAUSE)) : kept.finish(...outcome),
  };
  return { audit, down, rows: async () => kept.list({}) };
}

async function site() {
  const store = breakable();
  const started = await startWithApp({ audit: store.audit });
  started.listed.add(MAYA);
  return { ...store, started, cookie: await signInAs(started, SAM) };
}

const count = (started: Started, table: string) =>
  started.database.prepare(`SELECT * FROM "${table}"`).all().length;

/** Makes the database refuse one write, after the audit reserved it. */
const refuseWrite = (started: Started, on: string) => {
  started.database.exec(
    `CREATE TRIGGER refuse BEFORE ${on} BEGIN SELECT RAISE(ABORT, 'refused'); END`,
  );
};

/** A CLI's request, opened by Sam and not answered. */
async function waiting(started: Started, cookie: string) {
  const codes = await codesFor(started);
  expect((await openRequest(started, codes.user, cookie)).status).toBe(200);
  return codes;
}

const collected = async (started: Started, device: string): Promise<unknown> =>
  JSON.parse((await collect(started, device)).body);

describe("signing in a CLI", () => {
  it("records who allowed it and with what access, once", async () => {
    const { started, cookie, rows } = await site();
    const token = await loginCli(started, cookie, { scope: "read", machine: "sams-laptop" });
    const actions = await rows();
    const text: unknown = expect.any(String);
    const operation: unknown = expect.stringMatching(/^[0-9a-f]{64}$/u);
    const common = { command: "cli_sign_in.approve", person: SAM, surface: "web" };
    const metadata: unknown = { grant: "cli", id: text, scopes: ["read"] };
    expect(actions).toHaveLength(1);
    expect(actions).toMatchObject([{ ...common, operation, finished: text }]);
    const details: unknown = actions[0]?.metadata;
    expect(details).toStrictEqual(metadata);
    expect(JSON.stringify(actions)).not.toContain("sams-laptop");
    expect(JSON.stringify(actions)).not.toContain(token);
  });

  it("allows nothing while the audit is down, and works from the same code once it is back", async () => {
    const { started, cookie, down, rows } = await site();
    const { device, user } = await waiting(started, cookie);
    down.authorize = true;
    expect((await answerCode(started, user, "approve", { cookie })).status).toBe(503);
    expect(await collected(started, device)).toMatchObject({ error: "authorization_pending" });
    expect(count(started, "session")).toBe(1);
    expect(await rows()).toEqual([]);
    expect(printed.join("\n")).toContain("audit_write_failed");
    expect(printed.join("\n")).not.toContain(CAUSE);
    expect(printed.join("\n")).not.toContain(user);
    down.authorize = false;
    expect((await answerCode(started, user, "approve", { cookie })).status).toBe(200);
    expect(await rows()).toMatchObject([{ outcome: "succeeded" }]);
  });

  it("records a refusal, and refuses even while the audit is down", async () => {
    const { started, cookie, down, rows } = await site();
    for (const broken of [false, true]) {
      down.authorize = broken;
      const { device, user } = await waiting(started, cookie);
      expect((await answerCode(started, user, "deny", { cookie })).status).toBe(200);
      expect(await collected(started, device)).toMatchObject({ error: "access_denied" });
    }
    expect(await rows()).toMatchObject([{ command: "cli_sign_in.deny", outcome: "succeeded" }]);
  });

  it("takes one answer, however many arrive at once", async () => {
    const { started, cookie, rows } = await site();
    const { user } = await waiting(started, cookie);
    const answers = await Promise.all(
      (["approve", "approve", "deny"] as const).map(async (answer) =>
        answerCode(started, user, answer, { cookie }),
      ),
    );
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
    expect((await answerCode(started, user, "approve", { cookie })).status).not.toBe(200);
    expect(await rows()).toMatchObject([{ outcome: "succeeded" }]);
  });

  it("can't be used up by a stranger, another person, or a request that names a person", async () => {
    const { started, cookie, rows } = await site();
    const { device, user } = await waiting(started, cookie);
    const mayas = await signInAs(started, MAYA);
    expect((await answerCode(started, user, "approve", {})).status).toBe(401);
    expect((await answerCode(started, user, "approve", { cookie: mayas })).status).toBe(403);
    expect((await answerCode(started, user, "deny", { cookie: mayas })).status).toBe(403);
    expect(await rows()).toEqual([]);
    const body = { userCode: user, userId: "maya", person: MAYA, email: MAYA };
    const allowed = await call(started.port, "/api/auth/device/approve", body, { cookie });
    expect(allowed.status).toBe(200);
    expect(await rows()).toMatchObject([{ person: SAM }]);
    expect(field(await collected(started, device), "access_token")).not.toBe("");
  });

  it("stays unfinished when the approval fails, and says to start again", async () => {
    const { started, cookie, rows } = await site();
    const { device, user } = await waiting(started, cookie);
    refuseWrite(started, `UPDATE ON "deviceCode" WHEN NEW."status" = 'approved'`);
    const reply = await answerCode(started, user, "approve", { cookie });
    expect(reply.status).toBe(500);
    expect(reply.body).toContain("start again");
    expect(await rows()).toMatchObject([{ outcome: "authorized", finished: null }]);
    expect(field(await collected(started, device), "access_token")).toBe("");
    expect((await answerCode(started, user, "approve", { cookie })).status).toBe(409);
  });

  it("never reports success when the outcome can't be recorded", async () => {
    const { started, cookie, down, rows } = await site();
    const { user } = await waiting(started, cookie);
    down.finish = true;
    const reply = await answerCode(started, user, "approve", { cookie });
    expect(reply.status).toBe(500);
    expect(reply.body).toContain("may have gone through");
    expect(reply.body).not.toContain(CAUSE);
    expect(await rows()).toMatchObject([{ outcome: "authorized", finished: null }]);
  });

  it("ends at logout, with or without the audit", async () => {
    const { started, cookie, down, rows } = await site();
    for (const broken of [false, true]) {
      down.authorize = false;
      const token = await loginCli(started, cookie);
      const authorization = `Bearer ${token}`;
      expect(await started.signIn.cliPersonOf(authorization)).toMatchObject({ email: SAM });
      down.authorize = broken;
      await call(started.port, "/api/auth/sign-out", {}, { authorization, origin: "" });
      expect(await started.signIn.cliPersonOf(authorization)).toBeUndefined();
    }
    const ends = (await rows()).filter(({ command }) => command === "cli_sign_in.end");
    expect(ends).toMatchObject([
      {
        person: SAM,
        surface: "cli",
        outcome: "succeeded",
        metadata: { scopes: ["read", "write"] },
      },
    ]);
  });
});

/** The app's signed request, as the consent page holds it. */
async function asked(started: Started, cookie: string) {
  const reply = await call(started.port, authorizePath(started), undefined, { cookie });
  return next(reply).search.slice(1);
}

const answerApp = async (started: Started, cookie: string, body: object) =>
  call(started.port, "/api/auth/oauth2/consent", body, cookie === "" ? {} : { cookie });

describe("allowing an app", () => {
  it("records the access given, and none of the request", async () => {
    const { started, cookie, rows } = await site();
    const { callback } = await approve(started, {
      cookie,
      asked: "read write offline_access",
      granted: "read offline_access",
    });
    const [app] = await started.signIn.accounts.connections(SAM);
    const actions = await rows();
    expect(actions).toMatchObject([
      { command: "connected_app.approve", person: SAM, surface: "web", outcome: "succeeded" },
    ]);
    expect(actions[0]?.metadata).toEqual({
      grant: "app",
      id: app?.id ?? "",
      scopes: ["read", "offline_access"],
    });
    const text = `${JSON.stringify(actions)}${printed.join("\n")}`;
    for (const secret of [callback.searchParams.get("code") ?? "?", CLIENT_ID, "app-state"]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toContain("Test App");
  });

  it("allows nothing while the audit is down", async () => {
    const { started, cookie, down, rows } = await site();
    const query = await asked(started, cookie);
    down.authorize = true;
    const reply = await answerApp(started, cookie, { accept: true, oauth_query: query });
    expect(reply.status).toBe(503);
    expect(reply.body).not.toContain("code=");
    expect(count(started, "oauthConsent")).toBe(0);
    expect(await rows()).toEqual([]);
    expect(printed.join("\n")).not.toContain(CAUSE);
    // The app still has to ask.
    const again = await call(started.port, authorizePath(started), undefined, { cookie });
    expect(next(again).pathname).toBe("/connect/allow");
  });

  it("records a refusal, and refuses even while the audit is down", async () => {
    const { started, cookie, down, rows } = await site();
    for (const [state, broken] of [
      ["up", false],
      ["down", true],
    ] as const) {
      down.authorize = broken;
      const path = authorizePath(started).replace("app-state", state);
      const page = next(await call(started.port, path, undefined, { cookie }));
      const reply = await answerApp(started, cookie, {
        accept: false,
        oauth_query: page.search.slice(1),
      });
      expect(next(reply).searchParams.get("error")).toBe("access_denied");
    }
    expect(count(started, "oauthConsent")).toBe(0);
    expect(await rows()).toMatchObject([{ command: "connected_app.deny", outcome: "succeeded" }]);
  });

  it("takes one answer, however many arrive at once", async () => {
    const { started, cookie, rows } = await site();
    const query = await asked(started, cookie);
    const replies = await Promise.all(
      [true, true, false].map(async (accept) =>
        answerApp(started, cookie, { accept, oauth_query: query }),
      ),
    );
    expect(replies.filter(({ status }) => status === 409)).toHaveLength(2);
    expect(await rows()).toMatchObject([{ outcome: "succeeded" }]);
  });

  it("can't be used up without a session or with an altered request, nor name who acts", async () => {
    const { started, cookie, rows } = await site();
    const query = await asked(started, cookie);
    const answer = { accept: true, oauth_query: query };
    expect((await answerApp(started, "", answer)).status).toBe(401);
    const altered = { accept: true, oauth_query: query.replace("read", "write") };
    expect((await answerApp(started, cookie, altered)).status).toBeGreaterThanOrEqual(400);
    expect(await rows()).toEqual([]);
    const mayas = await signInAs(started, MAYA);
    await answerApp(started, mayas, { ...answer, accept: false });
    const reply = await answerApp(started, cookie, { ...answer, person: MAYA, userId: "maya" });
    expect(next(reply).searchParams.get("code")).toBeTruthy();
    const allowed = (await rows()).filter(({ command }) => command === "connected_app.approve");
    expect(allowed).toMatchObject([{ person: SAM, outcome: "succeeded" }]);
  });

  it("gives no code when the approval or its outcome can't be saved", async () => {
    for (const fails of ["approval", "outcome"]) {
      const { started, cookie, down, rows } = await site();
      const query = await asked(started, cookie);
      if (fails === "approval") {
        refuseWrite(started, `INSERT ON "oauthConsent"`);
      }
      down.finish = fails === "outcome";
      const reply = await answerApp(started, cookie, { accept: true, oauth_query: query });
      expect(reply.status).toBe(500);
      expect(reply.body).toContain("start again");
      expect(reply.body).not.toContain("code=");
      expect(await rows()).toMatchObject([{ outcome: "authorized", finished: null }]);
    }
  });

  it("isn't recorded when a token refreshes, and is once when the app gives up its access", async () => {
    const { started, cookie, rows } = await site();
    const { refresh } = await connect(started, { cookie });
    const renewed: unknown = JSON.parse((await refreshToken(started, refresh)).body);
    expect(await rows()).toHaveLength(1);
    const token = field(renewed, "refresh_token");
    for (const hint of ["refresh_token", "refresh_token"]) {
      const form = new URLSearchParams({ token, token_type_hint: hint, client_id: CLIENT_ID });
      await call(started.port, "/api/auth/oauth2/revoke", form.toString());
    }
    const ends = (await rows()).filter(({ command }) => command === "connected_app.withdraw");
    expect(ends).toMatchObject([
      { person: SAM, surface: "mcp", outcome: "succeeded", metadata: { grant: "app" } },
    ]);
    expect(JSON.stringify(ends)).not.toContain(token);
  });

  it("ends when the app gives it up, even while the audit is down", async () => {
    const { started, cookie, down } = await site();
    const { token, refresh } = await connect(started, { cookie });
    down.authorize = true;
    const form = new URLSearchParams({ token: refresh, client_id: CLIENT_ID });
    await call(started.port, "/api/auth/oauth2/revoke", form.toString());
    expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
    expect((await refreshToken(started, refresh)).status).toBe(400);
    expect(printed.join("\n")).toContain("audit_write_failed");
    expect(printed.join("\n")).not.toContain(refresh);
  });
});

it("a disconnect or a sign-out gives the audit safe facts, and really ends the access", async () => {
  const { started, cookie } = await site();
  const { accounts } = started.signIn;
  const { token } = await connect(started, { cookie });
  const cli = await loginCli(started, cookie, { scope: "read", machine: "sams-laptop" });
  const [app = { id: "" }] = await accounts.connections(SAM);
  const sessions = await accounts.sessions(SAM);
  const session = sessions.find(({ kind }) => kind === "cli") ?? { id: "", expiresAt: "" };
  const ended = [await accounts.disconnect(app.id), await accounts.endSession(session.id)];
  expect(ended).toEqual([
    { grant: "app", id: app.id, scopes: ["read", "offline_access"], person: SAM },
    {
      grant: "cli",
      id: session.id,
      scopes: ["read"],
      expires: session.expiresAt,
      person: SAM,
    },
  ]);
  expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
  expect(await started.signIn.cliPersonOf(`Bearer ${cli}`)).toBeUndefined();
});

it("takes an approval saved while it waited for the record as someone else's", async () => {
  const kept = memoryAudit();
  let reserved = 0;
  const slow: AuditStore = {
    ...kept,
    authorize: async (action) => {
      await delay(1100);
      reserved = Math.floor(Date.now() / 1000) * 1000;
      return kept.authorize(action);
    },
  };
  const grants = grantAudit(slow);
  await grants.answer(async () => {
    await grants.decide({
      command: "connected_app.approve",
      allows: true,
      person: SAM,
      surface: "web",
      key: "one",
      details: { grant: "app", scopes: ["read"] },
    });
    expect(grants.decidedAt().getTime()).toBeGreaterThanOrEqual(reserved);
    return new Response();
  });
});
