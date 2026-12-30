// Postgres storage for private personal preferences, Undo revisions, and do-not-learn blocks.
import Type from "typebox";
import { instant, rowsOf, type Queries, type Sql } from "../db/sql.ts";
import { preferenceDocument, savedPreference } from "./document.ts";
import {
  DoNotLearnEntry,
  type Preference,
  PreferenceReceipt,
  type ForgetOutcome,
  type MemoryStore,
  type SaveOptions,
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

/**
 * Each preference's Markdown, the only copy of its words. The older columns can't be null, so they
 * are empty beside one. Null in those from before. Forgetting deletes the rows, and this with them.
 */
export const MEMORY_DOCUMENTS: string[] = [
  "ALTER TABLE personal_preference ADD COLUMN IF NOT EXISTS document text",
  "ALTER TABLE personal_preference_revision ADD COLUMN IF NOT EXISTS document text",
];

const Document = Type.Union([Type.String(), Type.Null()]);
const PreferenceRow = Type.Object({
  category: Type.String(),
  value: Type.String(),
  document: Document,
  revision: Type.Integer(),
  updatedAt: Type.String(),
});
// The title comes from the Markdown, not a column on the row.
const ReceiptRow = Type.Object({
  ...Type.Omit(PreferenceReceipt, ["title"]).properties,
  document: Document,
});

const SELECT = `SELECT category, value, document, revision, ${instant("updated_at")} AS "updatedAt"
  FROM personal_preference`;

const preferencesOf = (rows: readonly unknown[]): Preference[] =>
  rowsOf(PreferenceRow, rows).map(({ document, value, ...row }) => ({
    ...row,
    ...savedPreference(document, row.category, value),
  }));

async function saveSql(
  sql: Sql,
  workspace: string,
  person: string,
  category: string,
  value: string,
  at: string,
  { explicit, ...labels }: SaveOptions,
): Promise<SaveOutcome> {
  const document = preferenceDocument(category, value, labels);
  const { title } = savedPreference(document, category, "");
  return sql.transaction(async (tx) => {
    const blocked = await tx.query(
      "SELECT 1 FROM personal_preference_block WHERE workspace = $1 AND person = $2 AND category = $3",
      [workspace, person, category],
    );
    if (blocked.rows.length > 0) {
      if (explicit !== true) {
        return { saved: false, reason: "blocked" };
      }
      await tx.query(
        "DELETE FROM personal_preference_block WHERE workspace = $1 AND person = $2 AND category = $3",
        [workspace, person, category],
      );
    }
    const existing = preferencesOf(
      (
        await tx.query(`${SELECT} WHERE workspace = $1 AND person = $2 AND category = $3`, [
          workspace,
          person,
          category,
        ])
      ).rows,
    )[0];
    const revision = (existing?.revision ?? 0) + 1;
    const action = existing === undefined ? "added" : "updated";
    const previousValue = existing?.value ?? null;
    await tx.query(
      `INSERT INTO personal_preference (workspace, person, category, value, revision, updated_at, document)
       VALUES ($1, $2, $3, '', $4, $5::timestamptz, $6)
       ON CONFLICT (workspace, person, category) DO UPDATE SET
         value = EXCLUDED.value, revision = EXCLUDED.revision, updated_at = EXCLUDED.updated_at,
         document = EXCLUDED.document`,
      [workspace, person, category, revision, at, document],
    );
    await tx.query(
      `INSERT INTO personal_preference_revision
         (workspace, person, category, revision, action, value, at, document)
       VALUES ($1, $2, $3, $4, $5, '', $6::timestamptz, $7)`,
      [workspace, person, category, revision, action, at, document],
    );
    return {
      saved: true,
      receipt: { action, category, title, value, previousValue, revision, at },
    };
  });
}

/** The newest changes to a preference that is still there, or all of them, the newest first. */
async function changesOf(
  sql: Queries,
  [workspace, person, category]: readonly [string, string, string],
  most: number | null,
) {
  const { rows } = await sql.query(
    `SELECT action, category, value, previous_value AS "previousValue", revision, document,
       ${instant("at")} AS at
     FROM personal_preference_revision
     WHERE workspace = $1 AND person = $2 AND category = $3
     ORDER BY revision DESC LIMIT $4`,
    [workspace, person, category, most],
  );
  return rowsOf(ReceiptRow, rows).map((row) => ({
    ...row,
    ...savedPreference(row.document, category, row.value),
  }));
}

/** The latest change to a preference that is still there. */
async function latestOf(
  sql: Queries,
  workspace: string,
  person: string,
  category: string,
): Promise<PreferenceReceipt | undefined> {
  const [latest, before] = await changesOf(sql, [workspace, person, category], 2);
  if (latest === undefined) {
    return undefined;
  }
  const { action, title, value, revision, at, document } = latest;
  // A change kept as a document leaves the value it replaced to the change before it.
  const replaced = document === null ? latest.previousValue : before?.value;
  if (action === "updated" && typeof replaced !== "string") {
    throw new Error("The preference's change before this one is missing.");
  }
  return { action, category, title, value, previousValue: replaced ?? null, revision, at };
}

async function undoSql(
  sql: Sql,
  workspace: string,
  person: string,
  category: string,
  at: string,
): Promise<UndoOutcome> {
  return sql.transaction(async (tx) => {
    const latest = await latestOf(tx, workspace, person, category);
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
      return { undone: true, action: "removed", value: null, erasedValue: latest.value };
    }
    await tx.query(
      `UPDATE personal_preference SET revision = $4, updated_at = $5::timestamptz,
         (value, document) = (SELECT value, document FROM personal_preference_revision
           WHERE workspace = $1 AND person = $2 AND category = $3 AND revision = $4)
       WHERE workspace = $1 AND person = $2 AND category = $3`,
      [workspace, person, category, latest.revision - 1, at],
    );
    return {
      undone: true,
      action: "restored",
      value: latest.previousValue,
      erasedValue: latest.value,
    };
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
    const erased = new Set<string>();
    for (const change of await changesOf(tx, [workspace, person, category], null)) {
      erased.add(change.value);
      if (change.previousValue !== null) {
        erased.add(change.previousValue);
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
        sql.query(`${SELECT} WHERE workspace = $1 AND person = $2 ORDER BY category`, [
          workspace,
          person,
        ]),
        sql.query(
          `SELECT category, ${instant("blocked_at")} AS "blockedAt"
           FROM personal_preference_block WHERE workspace = $1 AND person = $2 ORDER BY category`,
          [workspace, person],
        ),
      ]);
      return {
        preferences: preferencesOf(prefs.rows),
        blockedCategories: rowsOf(DoNotLearnEntry, blocks.rows),
      };
    },
    get: async (workspace, person, category) =>
      preferencesOf(
        (
          await sql.query(`${SELECT} WHERE workspace = $1 AND person = $2 AND category = $3`, [
            workspace,
            person,
            category,
          ])
        ).rows,
      )[0],
    receipt: async (workspace, person, category) => latestOf(sql, workspace, person, category),
    save: async (workspace, person, category, value, at, options) =>
      saveSql(sql, workspace, person, category, value, at, options ?? {}),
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
