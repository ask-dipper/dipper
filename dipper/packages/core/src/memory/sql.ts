// Postgres storage for private personal preferences, Undo revisions, and do-not-learn blocks.
import Type from "typebox";
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import {
  DoNotLearnEntry,
  Preference,
  PreferenceReceipt,
  type ForgetOutcome,
  type MemoryStore,
  type SaveOutcome,
  type UndoOutcome,
} from "./store.ts";

export const MEMORY_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS personal_preference (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    category text NOT NULL,
    value text NOT NULL,
    revision integer NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (workspace, person, category)
  )`,
  `CREATE TABLE IF NOT EXISTS personal_preference_revision (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    category text NOT NULL,
    revision integer NOT NULL,
    action text NOT NULL CHECK (action IN ('added', 'updated')),
    previous_value text,
    value text NOT NULL,
    at timestamptz NOT NULL,
    PRIMARY KEY (workspace, person, category, revision)
  )`,
  `CREATE TABLE IF NOT EXISTS personal_preference_block (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    category text NOT NULL,
    blocked_at timestamptz NOT NULL,
    PRIMARY KEY (workspace, person, category)
  )`,
];

const ValueRow = Type.Object({
  value: Type.String(),
  previousValue: Type.Union([Type.String(), Type.Null()]),
});

async function saveSql(
  sql: Sql,
  workspace: string,
  person: string,
  category: string,
  value: string,
  at: string,
  explicit: boolean,
): Promise<SaveOutcome> {
  return sql.transaction(async (tx) => {
    const blocked = await tx.query(
      "SELECT 1 FROM personal_preference_block WHERE workspace = $1 AND person = $2 AND category = $3",
      [workspace, person, category],
    );
    if (blocked.rows.length > 0) {
      if (!explicit) {
        return { saved: false, reason: "blocked" };
      }
      await tx.query(
        "DELETE FROM personal_preference_block WHERE workspace = $1 AND person = $2 AND category = $3",
        [workspace, person, category],
      );
    }
    const existing = rowsOf(
      Preference,
      (
        await tx.query(
          `SELECT category, value, revision, ${instant("updated_at")} AS "updatedAt"
           FROM personal_preference WHERE workspace = $1 AND person = $2 AND category = $3`,
          [workspace, person, category],
        )
      ).rows,
    )[0];
    const revision = (existing?.revision ?? 0) + 1;
    const action = existing === undefined ? "added" : "updated";
    const previousValue = existing?.value ?? null;
    await tx.query(
      `INSERT INTO personal_preference (workspace, person, category, value, revision, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::timestamptz)
       ON CONFLICT (workspace, person, category) DO UPDATE SET
         value = EXCLUDED.value, revision = EXCLUDED.revision, updated_at = EXCLUDED.updated_at`,
      [workspace, person, category, value, revision, at],
    );
    await tx.query(
      `INSERT INTO personal_preference_revision
         (workspace, person, category, revision, action, previous_value, value, at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)`,
      [workspace, person, category, revision, action, previousValue, value, at],
    );
    return {
      saved: true,
      receipt: { action, category, value, previousValue, revision, at },
    };
  });
}

async function undoSql(
  sql: Sql,
  workspace: string,
  person: string,
  category: string,
  at: string,
): Promise<UndoOutcome> {
  return sql.transaction(async (tx) => {
    const latest = rowsOf(
      PreferenceReceipt,
      (
        await tx.query(
          `SELECT action, category, value, previous_value AS "previousValue", revision, ${instant("at")} AS at
           FROM personal_preference_revision
           WHERE workspace = $1 AND person = $2 AND category = $3
           ORDER BY revision DESC LIMIT 1`,
          [workspace, person, category],
        )
      ).rows,
    )[0];
    if (latest === undefined) {
      return { undone: false };
    }
    await tx.query(
      `DELETE FROM personal_preference_revision
       WHERE workspace = $1 AND person = $2 AND category = $3 AND revision = $4`,
      [workspace, person, category, latest.revision],
    );
    if (latest.previousValue === null) {
      await tx.query(
        "DELETE FROM personal_preference WHERE workspace = $1 AND person = $2 AND category = $3",
        [workspace, person, category],
      );
      return { undone: true, action: "removed", value: null };
    }
    await tx.query(
      `UPDATE personal_preference SET value = $4, revision = $5, updated_at = $6::timestamptz
       WHERE workspace = $1 AND person = $2 AND category = $3`,
      [workspace, person, category, latest.previousValue, Math.max(1, latest.revision - 1), at],
    );
    return { undone: true, action: "restored", value: latest.previousValue };
  });
}

async function forgetSql(
  sql: Sql,
  workspace: string,
  person: string,
  category: string,
  at: string,
): Promise<ForgetOutcome> {
  return sql.transaction(async (tx) => {
    const revRows = rowsOf(
      ValueRow,
      (
        await tx.query(
          `SELECT value, previous_value AS "previousValue"
           FROM personal_preference_revision WHERE workspace = $1 AND person = $2 AND category = $3`,
          [workspace, person, category],
        )
      ).rows,
    );
    const erased = new Set<string>();
    for (const r of revRows) {
      erased.add(r.value);
      if (r.previousValue !== null) {
        erased.add(r.previousValue);
      }
    }
    await tx.query(
      "DELETE FROM personal_preference WHERE workspace = $1 AND person = $2 AND category = $3",
      [workspace, person, category],
    );
    await tx.query(
      "DELETE FROM personal_preference_revision WHERE workspace = $1 AND person = $2 AND category = $3",
      [workspace, person, category],
    );
    await tx.query(
      `INSERT INTO personal_preference_block (workspace, person, category, blocked_at)
       VALUES ($1, $2, $3, $4::timestamptz)
       ON CONFLICT (workspace, person, category) DO UPDATE SET blocked_at = EXCLUDED.blocked_at`,
      [workspace, person, category, at],
    );
    return { forgotten: true, erasedValues: [...erased] };
  });
}

export function sqlPreferences(sql: Sql): MemoryStore {
  return {
    list: async (workspace, person) => {
      const [prefs, blocks] = await Promise.all([
        sql.query(
          `SELECT category, value, revision, ${instant("updated_at")} AS "updatedAt"
           FROM personal_preference WHERE workspace = $1 AND person = $2 ORDER BY category`,
          [workspace, person],
        ),
        sql.query(
          `SELECT category, ${instant("blocked_at")} AS "blockedAt"
           FROM personal_preference_block WHERE workspace = $1 AND person = $2 ORDER BY category`,
          [workspace, person],
        ),
      ]);
      return {
        preferences: rowsOf(Preference, prefs.rows),
        blockedCategories: rowsOf(DoNotLearnEntry, blocks.rows),
      };
    },
    get: async (workspace, person, category) =>
      rowsOf(
        Preference,
        (
          await sql.query(
            `SELECT category, value, revision, ${instant("updated_at")} AS "updatedAt"
             FROM personal_preference WHERE workspace = $1 AND person = $2 AND category = $3`,
            [workspace, person, category],
          )
        ).rows,
      )[0],
    receipt: async (workspace, person, category, revision) =>
      rowsOf(
        PreferenceReceipt,
        (
          await sql.query(
            `SELECT action, category, value, previous_value AS "previousValue", revision, ${instant("at")} AS at
             FROM personal_preference_revision
             WHERE workspace = $1 AND person = $2 AND category = $3 AND revision = $4`,
            [workspace, person, category, revision],
          )
        ).rows,
      )[0],
    save: async (workspace, person, category, value, at, options) =>
      saveSql(sql, workspace, person, category, value, at, options?.explicit === true),
    undo: async (workspace, person, category, at) => undoSql(sql, workspace, person, category, at),
    forget: async (workspace, person, category, at) =>
      forgetSql(sql, workspace, person, category, at),
    unblock: async (workspace, person, category) => {
      const { rows } = await sql.query(
        `DELETE FROM personal_preference_block
         WHERE workspace = $1 AND person = $2 AND category = $3 RETURNING category`,
        [workspace, person, category],
      );
      return rows.length > 0;
    },
  };
}
