// Taking access away while the action audit is failing or never answers, through the web server's
// own commands and Better Auth's real stores. Afterwards every credential is tried and refused.
// And an approval that fails for the same reasons leaves nothing that works.
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixtureRepo, memoryAudit, memoryStores, pagesUrlOf, type AuditStore } from "@dipper/core";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { answerCode, codesFor, collect, loginCli, openRequest } from "../test/device-harness.ts";
import {
  authorizePath,
  connect,
  field,
  next,
  refreshToken,
  startWithApp,
} from "../test/oauth-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import {
  behindProxy,
  call,
  closeServers as closeSignIns,
  signInAs,
  type Started,
} from "../test/sign-in-harness.ts";
import { listedIn } from "./sign-in.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const ORIGIN = "https://acme.askdipper.com";

let printed: { mockRestore: () => void } | undefined;
beforeEach(() => {
  printed = spyOn(process.stdout, "write").mockImplementation(() => true);
});
afterEach(async () => {
  printed?.mockRestore();
  await closeServers();
  closeSignIns();
});

const never = async <T>(): Promise<T> => Promise.withResolvers<T>().promise;
const fail = async () => Promise.reject(new Error("private cause"));

type Fault = "fails" | "never answers";
const FAULTS: readonly Fault[] = ["fails", "never answers"];

/** A hosted workspace of its own, whose audit a test can break. */
async function host() {
  const kept = memoryAudit();
  const now: { fault?: Fault; at?: "start" | "outcome" } = {};
  const meet = async (at: "start" | "outcome"): Promise<void> => {
    if (now.fault === undefined || (now.at ?? at) !== at) {
      return;
    }
    await (now.fault === "fails" ? fail() : never<never>());
  };
  const audit: AuditStore = {
    ...kept,
    authorize: async (action) => {
      await meet("start");
      return kept.authorize(action);
    },
    finish: async (...outcome) => {
      await meet("outcome");
      await kept.finish(...outcome);
    },
  };
  const secret = randomUUID();
  const dir = await fixtureRepo();
  const auth = { secret, databaseUrl: "postgres://localhost/test" };
  const config = testConfig({ publicUrl: ORIGIN, repoDir: dir, auth });
  const started = await startWithApp({
    secret,
    audit,
    baseUrl: pagesUrlOf(config) ?? "",
    isListed: listedIn(dir),
  });
  const stores = { ...memoryStores(() => undefined), audit };
  const { port } = await startTestServer({ signIn: started.signIn, stores }, config);
  behindProxy(port, ORIGIN);
  return { ...started, port, dir, now, rows: async () => kept.list({}) };
}
type Hosted = Started & Awaited<ReturnType<typeof host>>;

const command = async (site: Hosted, name: string, headers: Record<string, string>, input = {}) =>
  call(site.port, `/api/commands/${name}`, input, headers);

const Done = Type.Object({ ok: Type.Literal(true), result: Type.Unknown() });
const Rows = Type.Array(Type.Object({ id: Type.String(), kind: Type.Optional(Type.String()) }));

/** Runs a command from someone's browser, which must work, and returns its result. */
async function ask(site: Hosted, name: string, cookie: string, input = {}): Promise<unknown> {
  return Value.Parse(Done, JSON.parse((await command(site, name, { cookie }, input)).body)).result;
}

/** Whether an API token or an app's access token still opens Dipper's MCP server. */
async function opensMcp(site: Hosted, token: string): Promise<number> {
  const headers = {
    authorization: `Bearer ${token}`,
    origin: "",
    accept: "application/json, text/event-stream",
  };
  const listing = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
  return (await call(site.port, "/mcp", listing, headers)).status;
}

/** Everything Sam can hold, each one working. */
async function everything(site: Hosted) {
  const cookie = await signInAs(site, SAM);
  const token = field(
    await ask(site, "token.create", cookie, { name: "Script", days: 7 }),
    "token",
  );
  const app = await connect(site, { cookie });
  const cli = await loginCli(site, cookie);
  const works = {
    token: async () => (await opensMcp(site, token)) === 200,
    app: async () => (await opensMcp(site, app.token)) === 200,
    cli: async () => {
      const headers = { origin: "", "x-dipper-client": "cli", authorization: `Bearer ${cli}` };
      return (await command(site, "app.list", headers)).status === 200;
    },
    browser: async () => (await command(site, "app.list", { cookie })).status === 200,
  };
  for (const each of Object.values(works)) {
    expect(await each()).toBe(true);
  }
  return { cookie, refresh: app.refresh, works };
}

const idIn = (list: unknown, kind?: string): string =>
  Value.Parse(Rows, list).find((row) => kind === undefined || row.kind === kind)?.id ?? "";

describe.each(FAULTS)("taking access away while the audit %s", (fault) => {
  it("ends a token, an app and a CLI for good, one by one", async () => {
    const site = await host();
    const { cookie, refresh, works } = await everything(site);
    const token = idIn(await ask(site, "token.list", cookie));
    const app = idIn(await ask(site, "connected_app.list", cookie));
    const session = idIn(await ask(site, "session.list", cookie), "cli");
    site.now.fault = fault;
    await ask(site, "token.revoke", cookie, { id: token });
    expect(await works.token()).toBe(false);
    expect(await works.app()).toBe(true);
    await ask(site, "connected_app.revoke", cookie, { id: app });
    expect(await works.app()).toBe(false);
    expect((await refreshToken(site, refresh)).status).toBe(400);
    expect(await works.cli()).toBe(true);
    await ask(site, "session.revoke", cookie, { id: session });
    expect(await works.cli()).toBe(false);
    expect(await works.browser()).toBe(true);
  }, 20_000);

  it("ends everything someone holds when they are removed", async () => {
    const site = await host();
    const { refresh, works } = await everything(site);
    const admin = await signInAs(site, MAYA);
    site.now.fault = fault;
    await ask(site, "access.edit", admin, { ops: [{ op: "person.remove", email: SAM }] });
    for (const each of Object.values(works)) {
      expect(await each()).toBe(false);
    }
    expect((await refreshToken(site, refresh)).status).toBe(400);
    // Asking for a new link to sign in with gets them none.
    const links = site.sentTo.length;
    await call(site.port, "/api/auth/sign-in/magic-link", { email: SAM });
    expect(site.sentTo).toHaveLength(links);
  }, 20_000);
});

describe.each(FAULTS)("giving access while the audit %s", (fault) => {
  it("leaves no token, app or CLI that works", async () => {
    const site = await host();
    const cookie = await signInAs(site, SAM);
    const { device, user } = await codesFor(site);
    await openRequest(site, user, cookie);
    const allow = next(await call(site.port, authorizePath(site), undefined, { cookie }));
    site.now.fault = fault;
    const query = { accept: true, oauth_query: allow.search.slice(1) };
    const [token, app, cli] = await Promise.all([
      command(site, "token.create", { cookie }, { name: "Script", days: 7 }),
      call(site.port, "/api/auth/oauth2/consent", query, { cookie }),
      answerCode(site, user, "approve", { cookie }),
    ]);
    expect(JSON.parse(token.body)).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect([app.status, cli.status]).toEqual([503, 503]);
    expect(app.body).not.toContain("code=");
    const reply: unknown = JSON.parse((await collect(site, device)).body);
    expect(reply).toMatchObject({ error: "authorization_pending" });
    for (const table of ["apikey", "oauthConsent", "oauthRefreshToken"]) {
      expect(site.database.prepare(`SELECT * FROM "${table}"`).all()).toEqual([]);
    }
    const open = site.database.prepare(`SELECT * FROM "session" WHERE "cliScope" IS NOT NULL`);
    expect(open.all()).toEqual([]);
    expect(await site.rows()).toEqual([]);
  }, 20_000);

  it("hands over no token or code when only the outcome is lost", async () => {
    const site = await host();
    const cookie = await signInAs(site, SAM);
    const allow = next(await call(site.port, authorizePath(site), undefined, { cookie }));
    site.now.fault = fault;
    site.now.at = "outcome";
    const query = { accept: true, oauth_query: allow.search.slice(1) };
    const [token, app] = await Promise.all([
      command(site, "token.create", { cookie }, { name: "Script", days: 7 }),
      call(site.port, "/api/auth/oauth2/consent", query, { cookie }),
    ]);
    expect(JSON.parse(token.body)).toMatchObject({ ok: false, error: { code: "unsure" } });
    expect(token.body).not.toContain("dipper_");
    expect(app.status).toBe(500);
    expect(app.body).not.toContain("code=");
    expect(await site.rows()).toMatchObject([{ outcome: "authorized" }, { outcome: "authorized" }]);
  }, 20_000);
});

it("doesn't let someone who was taken off the list allow an app with a browser still open", async () => {
  const site = await host();
  const cookie = await signInAs(site, SAM);
  const allow = next(await call(site.port, authorizePath(site), undefined, { cookie }));
  const file = join(site.dir, "access.yaml");
  const listed = await Bun.file(file).text();
  await writeFile(
    file,
    listed
      .split("\n")
      .filter((line) => !line.includes(SAM))
      .join("\n"),
  );
  const query = { accept: true, oauth_query: allow.search.slice(1) };
  const reply = await call(site.port, "/api/auth/oauth2/consent", query, { cookie });
  expect(reply.status).toBe(403);
  expect(await site.rows()).toEqual([]);
  // An approval saved now would work as soon as they were listed again.
  expect(site.database.prepare(`SELECT * FROM "oauthConsent"`).all()).toEqual([]);
});
