import { expect, it, onTestFinished, spyOn } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { localAudit } from "./audit-local.ts";
import { AUDIT_TABLES, readAction } from "./audit-sql.ts";

const at = "2026-11-18T14:00:00.000Z";
const base = { person: "sam@acme.com", surface: "web", at, command: "export.browser" } as const;
const metadata = {
  part: "answer",
  format: "csv",
  conversation: "1",
  call: "chart",
  reportedRows: 2,
  verifiedSession: true,
} as const;

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "audit-"));
  onTestFinished(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "audit"));
  const db = new DatabaseSync(join(root, "audit", "actions.sqlite"));
  onTestFinished(() => {
    db.close();
  });
  return { db, audit: localAudit(root) };
}

it("upgrades a local audit with existing actions and ignores columns added later", async () => {
  const { db, audit } = await workspace();
  for (const sql of AUDIT_TABLES) {
    db.exec(sql);
  }
  db.prepare(
    "INSERT INTO audit_action(operation,person,surface,at,command) VALUES ('a',?,?,?,?)",
  ).run(base.person, base.surface, at, "export.dataset");
  await audit.authorize({ ...base, operation: "b", metadata });
  db.exec("ALTER TABLE audit_action ADD COLUMN future TEXT DEFAULT 'private'");
  const pending = { ...base, outcome: "authorized", finished: null } as const;
  expect(await audit.list({})).toEqual([
    { ...pending, operation: "b", metadata },
    { ...pending, operation: "a", command: "export.dataset" },
  ]);
});

it("keeps a page and its cursor readable across invalid JSON and future metadata", async () => {
  const { db, audit } = await workspace();
  await audit.authorize({ ...base, operation: "z", metadata });
  const insert = db.prepare(
    "INSERT INTO audit_action(operation,person,surface,at,command,metadata) VALUES (?,?,?,?,?,?)",
  );
  for (const [op, value] of [
    ["y", null],
    ["x", "private-not-json"],
    ["w", JSON.stringify({ ...metadata, future: "private" })],
    ["v", JSON.stringify({ part: "future" })],
  ] as const) {
    insert.run(op, base.person, base.surface, at, base.command, value);
  }
  for (let i = 0; i < 96; i++) {
    insert.run(String(i).padStart(2, "0"), base.person, base.surface, at, base.command, null);
  }
  const page = await audit.list({});
  expect(page).toHaveLength(100);
  expect(page.slice(0, 5).map((row) => row.metadata)).toEqual([
    metadata,
    undefined,
    "unreadable",
    "unreadable",
    "unreadable",
  ]);
  expect(JSON.stringify(page)).not.toContain("private");
  const last = page.at(-1);
  if (!last) {
    throw new Error("Expected a cursor");
  }
  expect(await audit.list({ before: { at: last.at, operation: last.operation } })).toMatchObject([
    { operation: "00" },
  ]);
  expect(() => readAction({ ...last, outcome: "invalid", metadata: "broken" })).toThrow();
});

it.each([
  ["a writer", "BEGIN IMMEDIATE"],
  ["a reader", "BEGIN; SELECT * FROM audit_action"],
])("gives up in time on a file that %s holds, and writes nothing late", async (_who, hold) => {
  const { db, audit } = await workspace();
  await audit.authorize({ ...base, operation: "a" });
  db.exec(hold);
  if (hold.includes("SELECT")) {
    // exec finishes the read, so keep one open.
    db.prepare("SELECT * FROM audit_action").get();
  }
  const asked = performance.now();
  expect(
    (await rejectionOf(audit.authorize({ ...base, operation: "b" }, { timeoutMs: 300 }))).message,
  ).toContain("locked");
  expect(
    (await rejectionOf(audit.finish("a", "succeeded", at, undefined, { timeoutMs: 300 }))).message,
  ).toContain("locked");
  expect(performance.now() - asked).toBeLessThan(1500);
  db.exec("ROLLBACK");
  expect(await audit.list({})).toMatchObject([{ operation: "a", outcome: "authorized" }]);
});

it("stops before the next statement once the time is spent, and keeps nothing", async () => {
  const { db, audit } = await workspace();
  await audit.authorize({ ...base, operation: "a" });
  let looks = 0;
  let spentAfter = Infinity;
  const clock = spyOn(performance, "now").mockImplementation(() =>
    looks++ < spentAfter ? 0 : 301,
  );
  onTestFinished(() => {
    clock.mockRestore();
  });
  const write = async () => audit.authorize({ ...base, operation: "b" }, { timeoutMs: 300 });
  // Look once as it starts, then before every statement: the pragma, BEGIN, the tables, the
  // column, the insert and COMMIT.
  const statements = AUDIT_TABLES.length + 5;
  for (spentAfter = 1; spentAfter <= statements; spentAfter++) {
    looks = 0;
    expect((await rejectionOf(write())).message).toBe("No time is left for the audit file.");
    expect(db.prepare("SELECT operation FROM audit_action").all()).toMatchObject([
      { operation: "a" },
    ]);
  }
  looks = 0;
  expect(await write()).toBe(true);
  expect(looks).toBe(statements + 1);
});
