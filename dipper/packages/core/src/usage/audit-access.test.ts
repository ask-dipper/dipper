// The audit of commands that give or take away access: what it keeps, and what an outage stops.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { narrows } from "../access/narrows.ts";
import { findPerson, parseAccess } from "../access/access.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryAccounts } from "../test/accounts.ts";
import { memoryStore } from "../test/tokens.ts";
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
  return { losses, context, text, edit };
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
    const { edit, text } = await workspace();
    const toEditor = { op: "person.change", email: "omar@acme.com", role: "editor" };
    expect(findPerson(await text(), "omar@acme.com").role).toBe("developer");
    expect(await edit(noStart(), toEditor)).toMatchObject({ ok: true });
    expect(await edit(memoryAudit(), { ...toEditor, role: "viewer" })).toMatchObject({ ok: true });
    const before = await text();
    // The same request would now raise the role.
    expect(await edit(noStart(), toEditor)).toMatchObject({ ok: false });
    expect(await text()).toBe(before);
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
});
