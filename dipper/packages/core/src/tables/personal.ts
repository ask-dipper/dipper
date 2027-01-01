// The tables that held personal preferences and suggestions about repeated work, which Dipper no
// longer has (concept/privacy-and-retention.md). The earlier changes still make them, as a database
// that lacks those changes runs each in turn, and the last one here erases everything in them.
import { NOTED } from "../kernel/schema.ts";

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

const THEIRS = String.raw`'^(memory|discovery)\.'`;
/** Of a chat's set of writes, as the kernel keeps it: its calls, one row each. */
const CALLS = "jsonb_array_elements(run.input->'calls') WITH ORDINALITY AS made(call, n)";
/** Work that certainly holds nothing but calls of the removed commands. */
const REMOVED = `(
  (task = 'command:chat.call' AND input->'call'->>'command' ~ ${THEIRS})
  OR (task = 'command:one' AND input->>'command' ~ ${THEIRS})
  OR (task = 'command:chat.allowed' AND jsonb_typeof(input->'calls') = 'array'
    AND NOT EXISTS (SELECT 1 FROM ${CALLS} WHERE call->>'command' !~ ${THEIRS}))
)`;

/**
 * Clears the words of that work, and stops any still waiting, since its command is gone. The log
 * keeps who did what and when. A set that also holds other writes loses only those calls' input.
 */
const ERASE_WORK = `WITH cleared AS (
  UPDATE run SET input = 'null', title = NULL, work = NULL, memo = NULL, result = NULL,
    question = NULL, error = NULL, holder = NULL, lease = NULL, due = NULL,
    state = CASE WHEN ended IS NULL THEN 'stopped' ELSE state END,
    updated = CASE WHEN ended IS NULL THEN now() ELSE updated END,
    ended = coalesce(ended, now())
  WHERE ${REMOVED}
  RETURNING id
)
UPDATE action_log SET shown = NULL, target = NULL, error = NULL, body = NULL,
  because = CASE WHEN what IN (${NOTED.map((what) => `'${what}'`).join(", ")}) THEN NULL ELSE because END
  WHERE run IN (SELECT id FROM cleared)`;

const ERASE_MIXED = `UPDATE run SET input = jsonb_set(input, '{calls}', (
    SELECT jsonb_agg(CASE WHEN call->>'command' ~ ${THEIRS}
      THEN jsonb_set(call, '{input}', '"{}"') ELSE call END ORDER BY n) FROM ${CALLS}))
  WHERE task = 'command:chat.allowed' AND jsonb_typeof(input->'calls') = 'array'
    AND EXISTS (SELECT 1 FROM ${CALLS} WHERE call->>'command' ~ ${THEIRS})`;

/**
 * Erases, for everyone, the saved preferences with their revisions and do-not-learn settings, the
 * choices to turn memory and suggestions on or off, what was found to suggest, and the copies in
 * the work the chat kept. Suggestion items already in an Inbox stay, which the stores never show:
 * they hold no words about anyone's work (inbox/store.ts).
 */
export const ERASE_PERSONAL: string[] = [
  "DROP TABLE IF EXISTS personal_preference_revision",
  "DROP TABLE IF EXISTS personal_preference_block",
  "DROP TABLE IF EXISTS personal_preference",
  "DROP TABLE IF EXISTS personal_consent",
  "DROP TABLE IF EXISTS pattern_suggestion",
  "DROP TABLE IF EXISTS routine_suggestion",
  "DELETE FROM schedule_pass WHERE pass = 'suggestions'",
  ERASE_WORK,
  ERASE_MIXED,
];
