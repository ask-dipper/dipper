// Postgres storage for independent personal consent switches and 90-day pattern suggestions.
import Type from "typebox";
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import { firstNamedDay, startOf } from "../usage/rollup.ts";
import {
  applyConsentPatch,
  DEFAULT_CONSENT,
  StoredSuggestion,
  type ConsentState,
  type DiscoveryTable,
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

const ConsentRow = Type.Object({
  memoryEnabled: Type.Boolean(),
  memoryDecidedAt: Type.Union([Type.String(), Type.Null()]),
  routineSuggestionsEnabled: Type.Boolean(),
  routineSuggestionsDecidedAt: Type.Union([Type.String(), Type.Null()]),
});

async function readConsent(sql: Sql, workspace: string, person: string): Promise<ConsentState> {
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
  sql: Sql,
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

export function sqlDiscovery(sql: Sql): DiscoveryTable {
  return {
    consent: async (workspace, person) => readConsent(sql, workspace, person),
    setConsent: async (workspace, person, patch, at) =>
      writeConsent(sql, workspace, person, patch, at),
    suggestions: async (workspace, person) => {
      const { rows } = await sql.query(
        `SELECT pattern_key AS "patternKey", kind, dates,
                ${instant("detected_at")} AS "detectedAt",
                CASE WHEN dismissed_at IS NULL THEN NULL ELSE ${instant("dismissed_at")} END AS "dismissedAt",
                CASE WHEN taken_at IS NULL THEN NULL ELSE ${instant("taken_at")} END AS "takenAt"
         FROM pattern_suggestion WHERE workspace = $1 AND person = $2`,
        [workspace, person],
      );
      return rowsOf(StoredSuggestion, rows);
    },
    saveSuggestion: async (workspace, person, { patternKey, kind, dates, detectedAt }) => {
      await sql.query(
        `INSERT INTO pattern_suggestion (workspace, person, pattern_key, kind, dates, detected_at, dismissed_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, NULL)
         ON CONFLICT (workspace, person, pattern_key) DO UPDATE SET
           kind = EXCLUDED.kind,
           dates = EXCLUDED.dates,
           detected_at = EXCLUDED.detected_at`,
        [workspace, person, patternKey, kind, JSON.stringify(dates), detectedAt],
      );
    },
    dismiss: async (workspace, person, patternKey, at, taken = false) => {
      if (taken) {
        await sql.query(
          `INSERT INTO pattern_suggestion (workspace, person, pattern_key, kind, dates, detected_at, dismissed_at, taken_at)
           VALUES ($1, $2, $3, 'routine', '[]'::jsonb, $4::timestamptz, NULL, $4::timestamptz)
           ON CONFLICT (workspace, person, pattern_key) DO UPDATE SET
             dismissed_at = NULL,
             taken_at = EXCLUDED.taken_at`,
          [workspace, person, patternKey, at],
        );
        return;
      }
      await sql.query(
        `INSERT INTO pattern_suggestion (workspace, person, pattern_key, kind, dates, detected_at, dismissed_at)
         VALUES ($1, $2, $3, 'routine', '[]'::jsonb, $4::timestamptz, $4::timestamptz)
         ON CONFLICT (workspace, person, pattern_key) DO UPDATE SET
           dismissed_at = EXCLUDED.dismissed_at`,
        [workspace, person, patternKey, at],
      );
    },
    rollUp: async (today) => {
      const cutoff = startOf(firstNamedDay(today));
      await sql.query("DELETE FROM pattern_suggestion WHERE detected_at < $1::timestamptz", [
        cutoff,
      ]);
      await sql.query("DELETE FROM routine_suggestion WHERE detected_at < $1::timestamptz", [
        cutoff,
      ]);
    },
  };
}
