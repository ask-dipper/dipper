// The numbered schema changes: the web server applies the ones a database lacks as it starts, in
// one transaction, and a command only checks that the database isn't behind.
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { CHANGES } from "./changes.ts";
import type { Queries, Sql } from "./sql.ts";
import { checkSchema, updateSchema } from "./tables.ts";

/**
 * A database that keeps its version and what it was asked. A statement naming "fail" rejects, and
 * a transaction that rejects puts the version back, as Postgres rolls back.
 */
function versionedDatabase(start?: number): {
  readonly sql: Sql;
  readonly statements: string[];
  readonly version: () => number | undefined;
} {
  let version = start;
  let hasTable = start !== undefined;
  const statements: string[] = [];
  const query: Queries["query"] = async (text, values) => {
    statements.push(text);
    if (text.includes("fail")) {
      return Promise.reject(new Error(`can't run ${text}`));
    }
    if (/^CREATE TABLE IF NOT EXISTS schema_version\b/.test(text)) {
      hasTable = true;
    }
    if (text.startsWith("SELECT version FROM schema_version")) {
      if (!hasTable) {
        return Promise.reject(new Error('relation "schema_version" does not exist'));
      }
      return { rows: version === undefined ? [] : [{ version }] };
    }
    if (text.startsWith("INSERT INTO schema_version")) {
      version = Number(values?.[0]);
    }
    return { rows: [] };
  };
  const transaction: Sql["transaction"] = async (work) => {
    const before = { version, hasTable };
    try {
      return await work({ query });
    } catch (error) {
      ({ version, hasTable } = before);
      throw error;
    }
  };
  return { sql: { query, transaction }, statements, version: () => version };
}

const LIST = [["a1", "a2"], ["b"], ["c"]];

/** The statements a database was asked that are the changes' own. */
const changesRun = (statements: readonly string[]): string[] =>
  statements.filter((text) => /^[a-z]\d?$/.test(text) || text.includes("fail"));

describe("updating the schema as the web server starts", () => {
  it("applies every change in order to a new database and records the newest version", async () => {
    const { sql, statements, version } = versionedDatabase();
    await updateSchema(sql, LIST);
    expect(changesRun(statements)).toEqual(["a1", "a2", "b", "c"]);
    expect(version()).toBe(3);
  });

  it("locks before it makes or reads the version, so two servers take turns", async () => {
    const { sql, statements } = versionedDatabase();
    await updateSchema(sql, LIST);
    expect(statements[0]).toMatch(/^SELECT pg_advisory_xact_lock\(/);
    expect(statements[1]).toMatch(/^CREATE TABLE IF NOT EXISTS schema_version\b/);
  });

  it("applies only the changes after the database's version", async () => {
    const { sql, statements, version } = versionedDatabase(1);
    await updateSchema(sql, LIST);
    expect(changesRun(statements)).toEqual(["b", "c"]);
    expect(version()).toBe(3);
  });

  it("changes nothing on a database at or past the newest version", async () => {
    for (const start of [3, 4]) {
      const { sql, statements, version } = versionedDatabase(start);
      await updateSchema(sql, LIST);
      expect(changesRun(statements)).toEqual([]);
      expect(statements.join("\n")).not.toMatch(/INSERT/);
      expect(version()).toBe(start);
    }
  });

  it("keeps the old version when a change fails, since all of it is one transaction", async () => {
    const { sql, version } = versionedDatabase(1);
    expect((await rejectionOf(updateSchema(sql, [["a"], ["b"], ["fail"]]))).message).toMatch(
      /can't run fail/,
    );
    expect(version()).toBe(1);
  });
});

describe("checking the schema as a command opens the database", () => {
  it("passes a database at or past the code's version, without changing it", async () => {
    for (const start of [3, 4]) {
      const { sql, statements } = versionedDatabase(start);
      const completion: Promise<unknown> = checkSchema(sql, LIST);
      expect(await completion).toBeUndefined();
      expect(statements).toEqual(["SELECT version FROM schema_version"]);
    }
  });

  it("rejects a database behind the code, saying to start the web server", async () => {
    const { sql } = versionedDatabase(1);
    expect((await rejectionOf(checkSchema(sql, LIST))).message).toMatch(
      "The database is at version 1 and this code needs version 3. Start the web server to update it.",
    );
  });

  it("rejects a database no web server has updated", async () => {
    const { sql, statements } = versionedDatabase();
    expect((await rejectionOf(checkSchema(sql, LIST))).message).toMatch(
      /schema_version" does not exist/,
    );
    expect(statements.join("\n")).not.toMatch(/\b(CREATE|ALTER|DROP)\b/i);
  });
});

describe("Dipper's changes", () => {
  it("makes its tables in change 1, so a database made before the changes were numbered keeps them", () => {
    const [first] = CHANGES;
    const tables = (first ?? []).flatMap(
      (text) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(text.trim())?.[1] ?? [],
    );
    expect(tables).toEqual([
      "usage_event",
      "usage_daily",
      "usage_ledger",
      "app_pin",
      "chat_feedback",
      "chat_gap",
      "home_metric",
      "home_range",
      "alert",
      "alert_run",
    ]);
    for (const text of first ?? []) {
      expect(text.trim()).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS /);
    }
  });

  it("adds the alert run's as_of in change 2, where a table made before it lacks the column", () => {
    expect(CHANGES[1]).toEqual(["ALTER TABLE alert_run ADD COLUMN IF NOT EXISTS as_of text"]);
  });

  it("adds routine and routine_run in change 3", () => {
    const tables = (CHANGES[2] ?? []).flatMap(
      (text) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(text.trim())?.[1] ?? [],
    );
    expect(tables).toEqual(["routine", "routine_run"]);
  });

  it("adds home_offer in change 4", () => {
    expect(CHANGES[3]?.join("\n")).toMatch(/^CREATE TABLE IF NOT EXISTS home_offer \(/);
  });

  it("adds the separate custom_apps schema and state tables in change 6", () => {
    const sql = CHANGES[5]?.join("\n") ?? "";
    expect(sql).toContain("CREATE SCHEMA IF NOT EXISTS custom_apps");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS custom_apps.preference");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS custom_apps.record");
  });
});
