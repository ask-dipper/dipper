// Postgres storage for independent personal consent switches and 90-day pattern suggestions.
import Type from "typebox";
import { instant, rowsOf, type Queries, type Sql } from "../db/sql.ts";
import { firstNamedDay, startOf } from "../usage/rollup.ts";
import {
  applyConsentPatch,
  consentFor,
  Consenting,
  DEFAULT_CONSENT,
  StoredSuggestion,
  withOffer,
  type ConsentState,
  type Decision,
  type DiscoveryTable,
  type Offer,
} from "./store.ts";

export const DISCOVERY_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS personal_consent (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    memory_enabled boolean NOT NULL DEFAULT false,
    memory_decided_at timestamptz,
    routine_suggestions_enabled boolean NOT NULL DEFAULT false,
    routine_suggestions_decided_at timestamptz,
    PRIMARY KEY (workspace, person)
  )`,
  `CREATE TABLE IF NOT EXISTS routine_suggestion (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    subject_id uuid NOT NULL,
    revision text NOT NULL,
    dates jsonb NOT NULL,
    detected_at timestamptz NOT NULL,
    dismissed_at timestamptz,
    PRIMARY KEY (workspace, person, subject_id)
  )`,
  `CREATE INDEX IF NOT EXISTS routine_suggestion_detected ON routine_suggestion (detected_at)`,
];

export const PATTERN_SUGGESTION_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS pattern_suggestion (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    pattern_key text NOT NULL,
    kind text NOT NULL,
    dates jsonb NOT NULL,
    detected_at timestamptz NOT NULL,
    dismissed_at timestamptz,
    PRIMARY KEY (workspace, person, pattern_key)
  )`,
  `CREATE INDEX IF NOT EXISTS pattern_suggestion_detected ON pattern_suggestion (detected_at)`,
  `INSERT INTO pattern_suggestion (workspace, person, pattern_key, kind, dates, detected_at, dismissed_at)
   SELECT workspace, person, 'analysis:' || subject_id::text || ':' || revision, 'routine',
          dates, detected_at, dismissed_at
   FROM routine_suggestion
   ON CONFLICT (workspace, person, pattern_key) DO NOTHING`,
];

/** Versioned proposals, delivered once to the person's Inbox, and the yes to compare messages. */
export const DELIVERED_SUGGESTIONS: string[] = [
  `ALTER TABLE pattern_suggestion
    ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS proposal jsonb`,
  `ALTER TABLE personal_consent
    ADD COLUMN IF NOT EXISTS suggestions_looked_at timestamptz,
    ADD COLUMN IF NOT EXISTS messages_agreed_at timestamptz`,
];

const ConsentRow = Type.Object({
  memoryEnabled: Type.Boolean(),
  memoryDecidedAt: Type.Union([Type.String(), Type.Null()]),
  routineSuggestionsEnabled: Type.Boolean(),
  routineSuggestionsDecidedAt: Type.Union([Type.String(), Type.Null()]),
});

async function readConsent(sql: Queries, workspace: string, person: string): Promise<ConsentState> {
  const { rows } = await sql.query(
    // A row made by the other switch says nothing of memory until the person decides.
    `SELECT CASE WHEN memory_decided_at IS NULL THEN $3::boolean ELSE memory_enabled END AS "memoryEnabled",
            CASE WHEN memory_decided_at IS NULL THEN NULL ELSE ${instant("memory_decided_at")} END AS "memoryDecidedAt",
            routine_suggestions_enabled AS "routineSuggestionsEnabled",
            CASE WHEN routine_suggestions_decided_at IS NULL THEN NULL ELSE ${instant("routine_suggestions_decided_at")} END AS "routineSuggestionsDecidedAt"
     FROM personal_consent WHERE workspace = $1 AND person = $2`,
    [workspace, person, DEFAULT_CONSENT.memoryEnabled],
  );
  return rowsOf(ConsentRow, rows)[0] ?? { ...DEFAULT_CONSENT };
}

async function writeConsent(
  sql: Queries,
  workspace: string,
  person: string,
  patch: { readonly memory?: boolean; readonly routineSuggestions?: boolean },
  at: string,
): Promise<ConsentState> {
  const next = applyConsentPatch(await readConsent(sql, workspace, person), patch, at);
  await sql.query(
    `INSERT INTO personal_consent
       (workspace, person, memory_enabled, memory_decided_at, routine_suggestions_enabled, routine_suggestions_decided_at)
     VALUES ($1, $2, $3, $4::timestamptz, $5, $6::timestamptz)
     ON CONFLICT (workspace, person) DO UPDATE SET
       memory_enabled = EXCLUDED.memory_enabled,
       memory_decided_at = EXCLUDED.memory_decided_at,
       routine_suggestions_enabled = EXCLUDED.routine_suggestions_enabled,
       routine_suggestions_decided_at = EXCLUDED.routine_suggestions_decided_at`,
    [
      workspace,
      person,
      next.memoryEnabled,
      next.memoryDecidedAt,
      next.routineSuggestionsEnabled,
      next.routineSuggestionsDecidedAt,
    ],
  );
  return next;
}

const orNull = (column: string): string =>
  `CASE WHEN ${column} IS NULL THEN NULL ELSE ${instant(column)} END`;

const ROW = `pattern_key AS "patternKey", kind, dates, version, proposal,
  ${instant("detected_at")} AS "detectedAt",
  ${orNull("dismissed_at")} AS "dismissedAt",
  ${orNull("taken_at")} AS "takenAt"`;

const OPEN = "dismissed_at IS NULL AND taken_at IS NULL";

/** The yes, locked so one taken back at the same moment comes wholly before or after. */
const AGREED = {
  patterns: `SELECT ${instant("routine_suggestions_decided_at")} AS at FROM personal_consent
    WHERE workspace = $1 AND person = $2 AND routine_suggestions_enabled
      AND routine_suggestions_decided_at IS NOT NULL FOR SHARE`,
  messages: `SELECT ${instant("messages_agreed_at")} AS at FROM personal_consent
    WHERE workspace = $1 AND person = $2 AND messages_agreed_at IS NOT NULL FOR SHARE`,
} as const;
const At = Type.Object({ at: Type.String() });

/** Erases the rows `which` picks: one still waiting goes, one decided keeps only that it was. */
async function erase(tx: Queries, which: string, params: readonly unknown[]): Promise<void> {
  const theirs = `workspace = $1 AND person = $2 AND ${which}`;
  await tx.query(`DELETE FROM pattern_suggestion WHERE ${theirs} AND ${OPEN}`, params);
  await tx.query(
    `UPDATE pattern_suggestion SET dates = '[]'::jsonb, proposal = NULL WHERE ${theirs}`,
    params,
  );
}

const KEEP = `INSERT INTO pattern_suggestion
    (workspace, person, pattern_key, kind, dates, detected_at, version, proposal)
  VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, $7, $8::jsonb)
  ON CONFLICT (workspace, person, pattern_key) DO UPDATE SET
    kind = EXCLUDED.kind, dates = EXCLUDED.dates, detected_at = EXCLUDED.detected_at,
    version = EXCLUDED.version, proposal = EXCLUDED.proposal`;

async function keepOffer(
  sql: Sql,
  who: readonly [workspace: string, person: string],
  offer: Offer,
  consentedAt: string,
): Promise<StoredSuggestion | undefined> {
  return sql.transaction(async (tx) => {
    const agreed = await tx.query(AGREED[consentFor(offer.kind)], who);
    if (rowsOf(At, agreed.rows)[0]?.at !== consentedAt) {
      return undefined;
    }
    const { rows } = await tx.query(
      `SELECT ${ROW} FROM pattern_suggestion
       WHERE workspace = $1 AND person = $2 AND pattern_key = $3 FOR UPDATE`,
      [...who, offer.patternKey],
    );
    const row = withOffer(rowsOf(StoredSuggestion, rows)[0], offer);
    await tx.query(KEEP, [
      ...who,
      row.patternKey,
      row.kind,
      JSON.stringify(row.dates),
      row.detectedAt,
      row.version,
      row.proposal === null ? null : JSON.stringify(row.proposal),
    ]);
    return row;
  });
}

async function decide(
  sql: Sql,
  who: readonly [workspace: string, person: string],
  patternKey: string,
  { at, taken, version }: Decision,
): Promise<boolean> {
  const column = taken ? "taken_at" : "dismissed_at";
  const undecided = taken ? OPEN : "dismissed_at IS NULL";
  const { rows } =
    version === undefined
      ? await sql.query(
          `INSERT INTO pattern_suggestion AS kept
             (workspace, person, pattern_key, kind, dates, detected_at, ${column})
           VALUES ($1, $2, $3, 'routine', '[]'::jsonb, $4::timestamptz, $4::timestamptz)
           ON CONFLICT (workspace, person, pattern_key) DO UPDATE SET ${column} = EXCLUDED.${column}
           WHERE ${undecided.replaceAll(/(dismissed_at|taken_at)/g, "kept.$1")}
           RETURNING pattern_key`,
          [...who, patternKey, at],
        )
      : await sql.query(
          `UPDATE pattern_suggestion SET ${column} = $4::timestamptz
           WHERE workspace = $1 AND person = $2 AND pattern_key = $3 AND version = $5
             AND ${undecided}
           RETURNING pattern_key`,
          [...who, patternKey, at, version],
        );
  return rows.length > 0;
}

/** Forgets what is 90 days old: the row, and each day of evidence whose usage has gone. */
async function rollUp(sql: Sql, today: string): Promise<void> {
  const first = firstNamedDay(today);
  for (const table of ["pattern_suggestion", "routine_suggestion"]) {
    await sql.query(`DELETE FROM ${table} WHERE detected_at < $1::timestamptz`, [startOf(first)]);
  }
  await sql.query(
    `UPDATE pattern_suggestion SET dates = coalesce(
       (SELECT jsonb_agg(day) FROM jsonb_array_elements_text(dates) AS day WHERE day >= $1),
       '[]'::jsonb)
     WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(dates) AS day WHERE day < $1)`,
    [first],
  );
}

type Answers = Pick<DiscoveryTable, "offer" | "decide" | "reopen" | "withdraw" | "suggestions">;

function sqlAnswers(sql: Sql): Answers {
  return {
    suggestions: async (workspace, person) => {
      const { rows } = await sql.query(
        `SELECT ${ROW} FROM pattern_suggestion WHERE workspace = $1 AND person = $2`,
        [workspace, person],
      );
      return rowsOf(StoredSuggestion, rows);
    },
    offer: async (workspace, person, offer, consentedAt) =>
      keepOffer(sql, [workspace, person], offer, consentedAt),
    decide: async (workspace, person, patternKey, decision) =>
      decide(sql, [workspace, person], patternKey, decision),
    reopen: async (workspace, person, patternKey) => {
      await sql.query(
        `UPDATE pattern_suggestion SET taken_at = NULL
         WHERE workspace = $1 AND person = $2 AND pattern_key = $3`,
        [workspace, person, patternKey],
      );
    },
    withdraw: async (workspace, person, patternKeys) =>
      sql.transaction(async (tx) =>
        erase(tx, "pattern_key = ANY($3)", [workspace, person, patternKeys]),
      ),
  };
}

export function sqlDiscovery(sql: Sql): DiscoveryTable {
  return {
    ...sqlAnswers(sql),
    consent: async (workspace, person) => readConsent(sql, workspace, person),
    setConsent: async (workspace, person, patch, at) =>
      sql.transaction(async (tx) => {
        const next = await writeConsent(tx, workspace, person, patch, at);
        if (patch.routineSuggestions === false) {
          await tx.query(
            `UPDATE personal_consent SET messages_agreed_at = NULL
             WHERE workspace = $1 AND person = $2`,
            [workspace, person],
          );
          await erase(tx, "TRUE", [workspace, person]);
        }
        return next;
      }),
    messageConsent: async (workspace, person) => {
      const { rows } = await sql.query(
        `SELECT ${instant("messages_agreed_at")} AS at FROM personal_consent
         WHERE workspace = $1 AND person = $2 AND messages_agreed_at IS NOT NULL`,
        [workspace, person],
      );
      return rowsOf(At, rows)[0]?.at ?? null;
    },
    setMessageConsent: async (workspace, person, at) =>
      sql.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO personal_consent (workspace, person, messages_agreed_at)
           VALUES ($1, $2, $3::timestamptz)
           ON CONFLICT (workspace, person) DO UPDATE SET
             messages_agreed_at = EXCLUDED.messages_agreed_at`,
          [workspace, person, at],
        );
        if (at === null) {
          await erase(tx, "kind = 'preference'", [workspace, person]);
        }
      }),
    consenting: async (workspace) => {
      const { rows } = await sql.query(
        `SELECT person, ${instant("routine_suggestions_decided_at")} AS "decidedAt",
                ${orNull("suggestions_looked_at")} AS "lookedAt"
         FROM personal_consent
         WHERE workspace = $1 AND routine_suggestions_enabled
           AND routine_suggestions_decided_at IS NOT NULL
         ORDER BY person`,
        [workspace],
      );
      return rowsOf(Consenting, rows);
    },
    looked: async (workspace, person, at) => {
      await sql.query(
        `UPDATE personal_consent SET suggestions_looked_at = $3::timestamptz
         WHERE workspace = $1 AND person = $2`,
        [workspace, person, at],
      );
    },
    rollUp: async (today) => rollUp(sql, today),
  };
}
