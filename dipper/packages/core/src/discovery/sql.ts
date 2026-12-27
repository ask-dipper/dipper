// Postgres storage for independent personal consent switches and 90-day routine suggestions.
import Type from "typebox";
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import { firstNamedDay, startOf } from "../usage/rollup.ts";
import {
  applyConsentPatch,
  type ConsentState,
  type DiscoveryTable,
  type StoredSuggestion,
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

const ConsentRow = Type.Object({
  memoryEnabled: Type.Boolean(),
  memoryDecidedAt: Type.Union([Type.String(), Type.Null()]),
  routineSuggestionsEnabled: Type.Boolean(),
  routineSuggestionsDecidedAt: Type.Union([Type.String(), Type.Null()]),
});

const SuggestionRow = Type.Object({
  subjectId: Type.String(),
  revision: Type.String(),
  dates: Type.Array(Type.String()),
  detectedAt: Type.String(),
  dismissedAt: Type.Union([Type.String(), Type.Null()]),
});

const DEFAULT_CONSENT: ConsentState = {
  memoryEnabled: false,
  memoryDecidedAt: null,
  routineSuggestionsEnabled: false,
  routineSuggestionsDecidedAt: null,
};

async function readConsent(sql: Sql, workspace: string, person: string): Promise<ConsentState> {
  const { rows } = await sql.query(
    `SELECT memory_enabled AS "memoryEnabled",
            CASE WHEN memory_decided_at IS NULL THEN NULL ELSE ${instant("memory_decided_at")} END AS "memoryDecidedAt",
            routine_suggestions_enabled AS "routineSuggestionsEnabled",
            CASE WHEN routine_suggestions_decided_at IS NULL THEN NULL ELSE ${instant("routine_suggestions_decided_at")} END AS "routineSuggestionsDecidedAt"
     FROM personal_consent WHERE workspace = $1 AND person = $2`,
    [workspace, person],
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
        `SELECT subject_id AS "subjectId", revision, dates,
                ${instant("detected_at")} AS "detectedAt",
                CASE WHEN dismissed_at IS NULL THEN NULL ELSE ${instant("dismissed_at")} END AS "dismissedAt"
         FROM routine_suggestion WHERE workspace = $1 AND person = $2`,
        [workspace, person],
      );
      return rowsOf(SuggestionRow, rows).map((r): StoredSuggestion => r);
    },
    saveSuggestion: async (workspace, person, { subjectId, revision, dates, detectedAt }) => {
      await sql.query(
        `INSERT INTO routine_suggestion (workspace, person, subject_id, revision, dates, detected_at, dismissed_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, NULL)
         ON CONFLICT (workspace, person, subject_id) DO UPDATE SET
           revision = EXCLUDED.revision,
           dates = EXCLUDED.dates,
           detected_at = EXCLUDED.detected_at,
           dismissed_at = CASE WHEN routine_suggestion.revision = EXCLUDED.revision
             THEN routine_suggestion.dismissed_at ELSE NULL END`,
        [workspace, person, subjectId, revision, JSON.stringify(dates), detectedAt],
      );
    },
    dismiss: async (workspace, person, subjectId, revision, at) => {
      await sql.query(
        `INSERT INTO routine_suggestion (workspace, person, subject_id, revision, dates, detected_at, dismissed_at)
         VALUES ($1, $2, $3, $4, '[]'::jsonb, $5::timestamptz, $5::timestamptz)
         ON CONFLICT (workspace, person, subject_id) DO UPDATE SET
           revision = EXCLUDED.revision,
           dismissed_at = EXCLUDED.dismissed_at`,
        [workspace, person, subjectId, revision, at],
      );
    },
    rollUp: async (today) => {
      const cutoff = startOf(firstNamedDay(today));
      await sql.query("DELETE FROM routine_suggestion WHERE detected_at < $1::timestamptz", [
        cutoff,
      ]);
    },
  };
}
