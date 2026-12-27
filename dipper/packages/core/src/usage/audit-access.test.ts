// The audit of commands that give or take away access: what it keeps, and what an outage stops.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "bun:test";
import { changePerson } from "../access/edit.ts";
import { narrows } from "../access/narrows.ts";
import { findPerson, parseAccess } from "../access/access.ts";
import type { Context } from "../command.ts";
import { groupMoves } from "../commands/access-group-moves.ts";
import { groupOps } from "../commands/access-groups.ts";
import { personOps } from "../commands/access-people.ts";
import { scopeMoves } from "../commands/access-scope-moves.ts";
import { scopeOps } from "../commands/access-scopes.ts";
import { runCommand } from "../registry.ts";
import { withWriteLock } from "../repo/lock.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryAccounts } from "../test/accounts.ts";
import { memoryStore } from "../test/tokens.ts";
import { accessDetails } from "./audit-access.ts";
import { memoryAudit, type AuditLoss, type AuditStore } from "./audit.ts";
import { readAction } from "./audit-sql.ts";

const fake = fakeCube();
const ADMIN = "maya@acme.com";
const SAM = "sam@acme.com";

const reject = async () => Promise.reject(new Error("private cause"));
const SECRET = "dipper_the_secret";

const noStart = (): AuditStore => ({ ...memoryAudit(), authorize: reject });
const noOutcome = (): AuditStore => ({ ...memoryAudit(), finish: reject });

async function workspace(person = ADMIN) {
  const dir = await clientRepo(true);
  const losses: AuditLoss[] = [];
  const context: Context = {
    ...fake.as(person, dir),
    reportAuditLoss: (loss) => {
      losses.push(loss);
    },
  };
  const text = async () => readFile(join(dir, "access.yaml"), "utf8");
  const edit = async (audit: AuditStore, ...ops: object[]) =>
    runCommand("access.edit", { ops }, { ...context, audit });
  return { dir, losses, context, text, edit };
}

describe("API tokens", () => {
  it("record the ID, access and expiry, and never the token or its name", async () => {
    const { context } = await workspace(SAM);
    const audit = memoryAudit();
    const store = memoryStore();
    const tokens = {
      ...store,
      create: async (...asked: Parameters<typeof store.create>) => ({
        ...(await store.create(...asked)),
        token: SECRET,
      }),
    };
    const input = { name: "private label", days: 7 };
    const made = await runCommand("token.create", input, { ...context, audit, tokens });
    const [token] = await tokens.list(SAM);
    expect(await audit.list({})).toMatchObject([
      {
        command: "token.create",
        outcome: "succeeded",
        metadata: { grant: "token", id: token?.id, scopes: ["read"], expires: token?.expiresAt },
      },
    ]);
    const kept = JSON.stringify(await audit.list({}));
    expect(made.ok).toBe(true);
    expect(kept).not.toContain("private label");
    expect(made).toMatchObject({ result: { token: SECRET } });
    expect(kept).not.toContain(SECRET);
  });

  it("name the owner when an admin revokes one, and never repeat an ID nobody has", async () => {
    const { context } = await workspace();
    const audit = memoryAudit();
    const tokens = memoryStore();
    const { id } = await tokens.create(SAM, "Script", 7);
    const run = async (which: string) =>
      runCommand("token.revoke", { id: which }, { ...context, audit, tokens });
    expect(await run(id)).toMatchObject({ ok: true });
    const pasted = await run("dipper_pasted_secret");
    expect(pasted).toMatchObject({ ok: false, error: { code: "not_found" } });
    const [missed, revoked] = await audit.list({});
    const both = [missed, revoked].sort((a) => (a?.outcome === "succeeded" ? -1 : 1));
    expect(both).toMatchObject([
      { person: ADMIN, outcome: "succeeded", metadata: { grant: "token", id, person: SAM } },
      { person: ADMIN, outcome: "failed" },
    ]);
    expect(JSON.stringify([pasted, both])).not.toContain("pasted_secret");
  });

  it.each([
    ["start", noStart()],
    ["outcome", noOutcome()],
  ] as const)("are still revoked when the audit loses the %s", async (stage, audit) => {
    const { context, losses } = await workspace(SAM);
    const tokens = memoryStore();
    const { id } = await tokens.create(SAM, "Script", 7);
    expect(await runCommand("token.revoke", { id }, { ...context, audit, tokens })).toMatchObject({
      ok: true,
    });
    expect(await tokens.list()).toEqual([]);
    expect(losses).toEqual([{ command: "token.revoke", stage }]);
  });
});

it("an app and a session still end while the audit is down", async () => {
  const { context, losses } = await workspace(SAM);
  const ended: string[] = [];
  const end = async (id: string) => {
    ended.push(id);
    return Promise.resolve({ grant: "app" as const, id });
  };
  const accounts = { ...memoryAccounts(), disconnect: end, endSession: end };
  for (const command of ["connected_app.revoke", "session.revoke"]) {
    const answer = await runCommand(
      command,
      { id: command },
      { ...context, accounts, audit: noStart() },
    );
    expect(answer).toMatchObject({ ok: true });
  }
  expect(ended).toEqual(["connected_app.revoke", "session.revoke"]);
  expect(losses).toHaveLength(2);
});

describe("access.edit", () => {
  const take = { op: "person.change", email: SAM, role: "viewer" };
  const give = { op: "person.change", email: SAM, role: "developer" };

  it("records who gets what, without the descriptions people write", async () => {
    const { edit } = await workspace();
    const audit = memoryAudit();
    const group = { op: "group.create", group: "brand", description: "private words" };
    expect(await edit(audit, { ...group, people: [SAM] }, give)).toMatchObject({ ok: true });
    const [action] = await audit.list({});
    expect(action?.metadata).toEqual({
      grant: "account",
      changes: [
        { op: "group.create", group: "brand", people: [SAM] },
        { op: "person.change", email: SAM, role: "developer" },
      ],
    });
  });

  it("takes access away without the audit, and reports the loss", async () => {
    for (const [stage, audit] of [
      ["start", noStart()],
      ["outcome", noOutcome()],
    ] as const) {
      const { edit, text, losses } = await workspace();
      expect(
        await edit(audit, take, { op: "person.remove", email: "omar@acme.com" }),
      ).toMatchObject({ ok: true });
      expect(findPerson(await text(), SAM).role).toBe("viewer");
      expect(await text()).not.toContain("omar@acme.com");
      expect(losses).toEqual([{ command: "access.edit", stage }]);
    }
  });

  it("gives nothing without the audit, alone or mixed, and says a removal still works", async () => {
    const { edit, text, losses } = await workspace();
    const before = await text();
    const message: unknown = expect.stringContaining("of its own");
    for (const ops of [
      [give],
      [take, give],
      [take, { op: "scope.give", scope: "pii", people: [SAM] }],
    ]) {
      expect(await edit(noStart(), ...ops)).toMatchObject({ ok: false, error: { message } });
    }
    expect(await text()).toBe(before);
    expect(losses).toEqual([]);
  });

  it("judges a role by what the person holds when it is saved, not when it was asked", async () => {
    const { edit, text, dir } = await workspace();
    const omar = "omar@acme.com";
    const toEditor = { op: "person.change", email: omar, role: "editor" };
    expect(findPerson(await text(), omar).role).toBe("developer");
    // Asked while omar is a developer, so it would lower his role. Someone else holds the file, and
    // makes him a viewer before it gets its turn, so it would raise it.
    const asked = Promise.withResolvers<null>();
    const audit: AuditStore = {
      ...memoryAudit(),
      authorize: async () => {
        asked.resolve(null);
        return reject();
      },
    };
    const { late, viewer } = await withWriteLock(dir, async () => {
      const waiting = edit(audit, toEditor);
      await asked.promise;
      await delay(100);
      const lowered = changePerson(await text(), omar, { role: "viewer" });
      await writeFile(join(dir, "access.yaml"), lowered);
      return { late: waiting, viewer: lowered };
    }).then(async ({ late: waiting, viewer: lowered }) => ({
      late: await waiting,
      viewer: lowered,
    }));
    expect(late).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(await text()).toBe(viewer);
  });

  it("refuses a removal with any other field", async () => {
    const { edit, text } = await workspace();
    const before = await text();
    expect(await edit(noStart(), { ...take, note: "x" })).toMatchObject({ ok: false });
    expect(await edit(noStart(), { ...take, admin: true })).toMatchObject({ ok: false });
    expect(await text()).toBe(before);
  });
});

it("a change narrows access only when nobody holds anything new", async () => {
  const { text } = await workspace();
  const access = parseAccess(await text());
  const [first, ...rest] = access.people;
  if (first === undefined) {
    throw new Error("The fixture lists nobody.");
  }
  const having = (more: object) => ({ ...access, people: [{ ...first, ...more }, ...rest] });
  expect(narrows(access, access)).toBe(true);
  expect(narrows(access, { ...access, people: rest })).toBe(true);
  expect(narrows({ ...access, people: rest }, access)).toBe(false);
  for (const more of [
    { groups: [...first.groups, "new"] },
    { scopes: [...(first.scopes ?? []), "new"] },
    { ownScopes: [...(first.ownScopes ?? []), "new"] },
  ]) {
    expect(narrows(access, having(more))).toBe(false);
    expect(narrows(having(more), access)).toBe(true);
  }
});

it("reads details that Postgres holds as a string as damage, never as details", () => {
  const metadata = { grant: "token", id: "abc", scopes: ["read"] };
  const row = {
    operation: "a",
    command: "token.create",
    person: SAM,
    surface: "web",
    at: "2026-11-18T14:00:00.000Z",
    outcome: "succeeded",
    finished: null,
  };
  expect(readAction({ ...row, metadata })).toMatchObject({ metadata });
  expect(readAction({ ...row, metadata: JSON.stringify(metadata) }).metadata).toBe("unreadable");
  const chat = { grant: "chat", conversation: "12", people: [SAM], teams: ["brand"] };
  expect(readAction({ ...row, metadata: chat })).toMatchObject({ metadata: chat });
  expect(readAction({ ...row, metadata: { ...chat, title: "private" } }).metadata).toBe(
    "unreadable",
  );
});

describe("an audit that doesn't answer", () => {
  const never = async <T>(): Promise<T> => Promise.withResolvers<T>().promise;

  /** Runs one command on a token of Sam's, and says how long it took and what the audit was asked. */
  async function timedRun(command: "token.create" | "token.revoke", ways: Partial<AuditStore>) {
    const { context, losses } = await workspace(SAM);
    const tokens = memoryStore();
    const { id } = await tokens.create(SAM, "Script", 7);
    const limits: number[] = [];
    const finished: string[] = [];
    const kept = memoryAudit();
    const audit: AuditStore = {
      ...kept,
      authorize: async (action, limit) => {
        limits.push(limit?.timeoutMs ?? Infinity);
        return (ways.authorize ?? kept.authorize)(action, limit);
      },
      finish: async (...asked) => {
        limits.push(asked[4]?.timeoutMs ?? Infinity);
        finished.push(asked[0]);
        return (ways.finish ?? kept.finish)(...asked);
      },
    };
    const input = command === "token.create" ? { name: "New", days: 7 } : { id };
    const started = performance.now();
    const answer = await runCommand(command, input, { ...context, audit, tokens });
    const ms = performance.now() - started;
    return { answer, ms, losses, limits, finished, left: (await tokens.list()).length };
  }

  it("holds a removal up for 2 seconds in all, then it goes ahead and is reported", async () => {
    const slow = async () => delay(1200, true);
    const [start, outcome, both] = await Promise.all([
      timedRun("token.revoke", { authorize: never }),
      timedRun("token.revoke", { finish: never }),
      timedRun("token.revoke", { authorize: slow, finish: never }),
    ]);
    for (const { answer, ms, left } of [start, outcome, both]) {
      expect(answer).toMatchObject({ ok: true });
      expect(left).toBe(0);
      expect(ms).toBeGreaterThan(1900);
      expect(ms).toBeLessThan(3000);
    }
    expect(start.losses).toEqual([{ command: "token.revoke", stage: "start" }]);
    expect(start.finished).toEqual([]);
    expect(outcome.losses).toEqual([{ command: "token.revoke", stage: "outcome" }]);
    expect(both.losses).toEqual(outcome.losses);
    // The store is told how long is left, so it can stop too.
    expect(both.limits[0]).toBe(2000);
    expect(both.limits[1]).toBeLessThan(900);
  }, 10_000);

  it("never finishes a record that was reserved too late", async () => {
    const revoked = await timedRun("token.revoke", { authorize: async () => delay(2300, true) });
    await delay(600);
    expect(revoked.answer).toMatchObject({ ok: true });
    expect(revoked.finished).toEqual([]);
  }, 10_000);

  it("gives nothing without a record, and is unsure without an outcome", async () => {
    const [start, outcome] = await Promise.all([
      timedRun("token.create", { authorize: never }),
      timedRun("token.create", { finish: never }),
    ]);
    expect(start.answer).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(start.left).toBe(1);
    expect(start.finished).toEqual([]);
    expect(outcome.answer).toMatchObject({ ok: false, error: { code: "unsure" } });
    expect(outcome.finished).toHaveLength(1);
    expect(JSON.stringify(outcome.answer)).not.toContain("token:");
  }, 15_000);

  it("counts an answer that comes back too late as none, though no timer could fire", async () => {
    // SQLite works without letting anything else run, so it can overrun and still answer.
    const blocked = (ms: number) => async () => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      return Promise.resolve(true);
    };
    const revoked = await timedRun("token.revoke", { authorize: blocked(2050) });
    expect(revoked.answer).toMatchObject({ ok: true });
    expect(revoked.losses).toEqual([{ command: "token.revoke", stage: "start" }]);
    expect(revoked.finished).toEqual([]);
    const created = await timedRun("token.create", { authorize: blocked(5050) });
    expect(created.answer).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(created.left).toBe(1);
  }, 15_000);

  it("takes none of the removal's own time from the wait", async () => {
    const { context, losses } = await workspace(SAM);
    const tokens = memoryStore();
    const { id } = await tokens.create(SAM, "Script", 7);
    const slow: Context["tokens"] = {
      ...tokens,
      revoke: async (...asked) => {
        await delay(2100);
        return tokens.revoke(...asked);
      },
    };
    const audit = memoryAudit();
    await runCommand("token.revoke", { id }, { ...context, audit, tokens: slow });
    expect(await audit.list({})).toMatchObject([{ outcome: "succeeded" }]);
    expect(losses).toEqual([]);
  }, 10_000);
});

describe("the details of an access.edit", () => {
  const known: Record<string, object> = {
    "person.add": { email: SAM, role: "viewer", groups: ["brand"], scopes: ["pii"] },
    "person.change": { email: SAM, admin: false },
    "person.remove": { email: SAM },
    "group.create": { group: "brand", people: [SAM] },
    "group.describe": { group: "brand" },
    "group.add_people": { group: "brand", people: [SAM] },
    "group.remove_people": { group: "brand", people: [SAM] },
    "group.rename": { group: "brand", to: "ads" },
    "group.remove": { group: "brand" },
    "scope.create": { scope: "pii", people: [SAM], groups: ["brand"] },
    "scope.describe": { scope: "pii" },
    "scope.give": { scope: "pii", people: [SAM] },
    "scope.take": { scope: "pii", groups: ["brand"] },
    "scope.rename": { scope: "pii", to: "contact" },
    "scope.remove": { scope: "pii" },
  };

  it("cover every op, and leave out its description", () => {
    const ops = [...personOps, ...groupOps, ...groupMoves, ...scopeOps, ...scopeMoves];
    expect(Object.keys(known).toSorted()).toEqual(ops.map(({ name }) => name).toSorted());
    for (const [op, fields] of Object.entries(known)) {
      const asked = { op, ...fields, description: "private words" };
      const details: unknown = accessDetails("access.edit", { ops: [asked] });
      expect(details).toEqual({ grant: "account", changes: [{ op, ...fields }] });
    }
  });

  it("read as damage with an unknown op, no target or no change, beside rows that are fine", () => {
    const base = { command: "access.edit", person: ADMIN, surface: "web", finished: null } as const;
    const read = (changes: object[]) =>
      readAction({
        ...base,
        operation: "a",
        at: "2026-11-18T14:00:00.000Z",
        outcome: "succeeded",
        metadata: { grant: "account", changes },
      }).metadata;
    const fine = { op: "person.remove", email: SAM };
    expect(read([fine])).toMatchObject({ changes: [fine] });
    const broken = Object.entries(known).map(([op, fields]) => {
      const [, ...others] = Object.entries(fields);
      return { op, ...Object.fromEntries(others) };
    });
    for (const bad of [
      { op: "person.future", email: SAM },
      { ...fine, email: "" },
      { op: "person.change", email: SAM },
      { op: "group.add_people", group: "brand", people: [] },
      { op: "group.remove_people", group: "brand", people: [] },
      { op: "scope.give", scope: "pii" },
      { op: "scope.give", scope: "pii", people: [], groups: [] },
      { op: "scope.take", scope: "pii", groups: [] },
      ...broken,
    ]) {
      expect(read([fine, bad])).toBe("unreadable");
    }
    expect(read([])).toBe("unreadable");
    for (const some of [
      { op: "scope.give", scope: "pii", people: [SAM], groups: [] },
      { op: "scope.take", scope: "pii", people: [], groups: ["brand"] },
      { op: "person.change", email: SAM, role: "viewer", admin: false },
      { op: "group.create", group: "brand", people: [] },
    ]) {
      const details: unknown = read([some]);
      expect(details).toEqual({ grant: "account", changes: [some] });
    }
  });
});
