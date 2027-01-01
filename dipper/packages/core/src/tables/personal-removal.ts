// Personal preferences and suggestions about repeated work were removed
// (concept/privacy-and-retention.md). This erases everything a database still holds of them.
import { NOTED } from "../kernel/schema.ts";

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
