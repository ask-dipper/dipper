// Every change to the shape of Dipper's tables in the stack's Postgres since Dipper 0.18.0, in
// order. The web server applies the ones a database lacks as it starts, as stack.migrate does when
// asked (update.ts). A new database gets the tables in baseline.ts, then any change after them.
//
// Never edit a change once it has shipped: a database that already has it won't run it again. To
// add, rename, or retype a table, column, or index, add a change at the end.

import { ONE_JOB_TABLE } from "./job-table.ts";
import { ERASE_PERSONAL } from "./personal-removal.ts";
import { CLOSE_REQUEST_RUNS } from "./request-removal.ts";

/** The change Dipper 0.18.0 was at. No database from before it can be updated here. */
export const OLDEST_VERSION = 65;

/** What a routine the workspace owned was doing, which nothing can go on with. */
const LEFT_GOING = "person LIKE 'routine:%' AND state IN ('ready', 'running', 'waiting')";
/** A change cut off partway may have happened. */
const IN_DOUBT = "state = 'running' AND began AND change";
const CUT_OFF = "'It was stopped partway, so check what it did.'";

// Each goes back to whoever handed it over, paused, to start a new chat. Their old chat stays the
// routine's, so nobody gains a way into it, and its run history loses the words taken from it.
// Lent sign-ins go with the column.
/** The notices sent to those who looked after it, whose questions can't be answered any more. */
const ITS_NOTICES = `SELECT 1 FROM routine
  WHERE workspace IS NOT NULL AND t.id LIKE 'routine-' || routine.id || '-%'`;
const RETURN_WORKSPACE_ROUTINES: readonly string[] = [
  `UPDATE inbox_thread t SET body = jsonb_set(body, '{messages}', (
      SELECT jsonb_agg((message - 'questionId') || CASE WHEN message->'question' = 'true'
        THEN '{"question":false}'::jsonb ELSE '{}' END ORDER BY position)
      FROM jsonb_array_elements(body->'messages') WITH ORDINALITY AS m(message, position)))
    WHERE body->'messages' @> '[{"question":true}]' AND EXISTS (${ITS_NOTICES})`,
  `UPDATE inbox_member t SET needs_answer = false
    WHERE EXISTS (${ITS_NOTICES.replace("t.id", "t.thread")})`,
  `INSERT INTO action_log (run, task, person, origin, at, what, via, error, because)
    SELECT id, task, person, origin, now(), CASE WHEN ${IN_DOUBT} THEN 'unknown' ELSE 'stopped' END,
      'clock', CASE WHEN ${IN_DOUBT} THEN ${CUT_OFF} END, 'The workspace no longer owns routines.'
    FROM run WHERE ${LEFT_GOING}`,
  `UPDATE run SET state = CASE WHEN ${IN_DOUBT} THEN 'unknown' ELSE 'stopped' END,
      error = CASE WHEN ${IN_DOUBT} THEN ${CUT_OFF} END, question = NULL, holder = NULL,
      lease = NULL, due = NULL, began = false, stuck = false, updated = now(), ended = now()
    WHERE ${LEFT_GOING}`,
  `UPDATE routine_run SET outcome = CASE WHEN outcome = 'waiting' THEN 'skipped' ELSE outcome END,
      summary = NULL, error = NULL, conversation = NULL, continuation = NULL
    WHERE routine IN (SELECT id FROM routine WHERE workspace IS NOT NULL)`,
  `UPDATE routine SET owner = workspace->>'by', state = 'paused', conversation = NULL,
      paused_reason = 'The workspace no longer owns routines, so this one is yours again. Turn it on to run it with your own access, or remove it.',
      updated_at = date_trunc('milliseconds', now())
    WHERE workspace IS NOT NULL`,
  "ALTER TABLE routine DROP COLUMN workspace",
];

/**
 * Records saved in a draft's previews are thrown away (concept/custom-apps.md), so none are kept
 * aside to restore, and nothing would read or delete those that were.
 */
const DROP_KEPT_RECORDS: readonly string[] = [
  "DELETE FROM custom_apps.record WHERE scope = 'kept'",
  "ALTER TABLE custom_apps.record DROP COLUMN kept_at, DROP COLUMN kept_for",
];

/** The changes, in order. The first is number 66. */
export const CHANGES: readonly (readonly string[])[] = [
  // Long-running work is removed. Only run.start ever titled a run, and it alone used command:work,
  // so nothing else matches. What is still open would wait for good, so it stops, and retention
  // then clears it. command:work is also what run.retry refuses.
  [
    `WITH stopped AS (
      UPDATE run SET state = 'stopped', task = 'command:work', due = NULL, holder = NULL,
        lease = NULL, stuck = false, updated = now(), ended = now()
      WHERE parent IS NULL AND ended IS NULL AND (title IS NOT NULL OR task = 'command:work')
      RETURNING id, task, person, origin
    )
    INSERT INTO action_log (run, task, person, origin, at, what, via)
    SELECT id, task, person, origin, now(), 'stopped', 'clock' FROM stopped`,
    // One cancelled before could be tried again, and would then wait for good.
    "UPDATE run SET task = 'command:work' WHERE title IS NOT NULL AND state = 'stopped'",
    // Home no longer has the In progress widget. Other items keep their places.
    `UPDATE home_desk SET version = version + 1, data = jsonb_set(data, '{layout,items}', (
      SELECT coalesce(jsonb_agg(item ORDER BY place), '[]'::jsonb)
      FROM jsonb_array_elements(data->'layout'->'items') WITH ORDINALITY AS tile(item, place)
      WHERE item->>'kind' IS DISTINCT FROM 'work'
    ))
    WHERE jsonb_path_exists(data, '$.layout.items[*] ? (@.kind == "work")')`,
  ],
  // Personal preferences and suggestions about repeated work are gone, and what they kept with them.
  ERASE_PERSONAL,
  // Inbox requests are gone. Their unfinished runs are closed, and no other run is touched.
  CLOSE_REQUEST_RUNS,
  // An AI routine only reads (concept/routines.md), so no routine holds a standing permission.
  ["ALTER TABLE routine DROP COLUMN grants"],
  // The workspace no longer owns routines (concept/routines.md#owner-access-and-cost).
  RETURN_WORKSPACE_ROUTINES,
  // Phones show only a notice (concept/interface.md#shared-states), so their Pulse choices are gone.
  ["DROP TABLE pulse_choice"],
  DROP_KEPT_RECORDS,
  // One table of jobs replaces the workflow engine.
  ONE_JOB_TABLE,
  // Nothing reads any of these (concept/privacy-and-retention.md): the notes and events an older
  // Dipper kept, what chat said the model lacked, and routines' runs from before jobs held them.
  [
    `DROP TABLE note, note_subject, note_revision, note_action, note_supersession, note_withdrawal,
      note_erasure, business_event, business_event_revision, chat_gap, routine_run`,
    "DROP FUNCTION note_keeps",
  ],
  // Usage events say what ran and who ran it, and no longer what set it off.
  [
    "DROP TABLE usage_origin",
    "ALTER TABLE usage_event DROP COLUMN activity",
    "ALTER TABLE usage_daily DROP COLUMN requests",
  ],
];

/** The change this code needs. */
export const NEWEST_VERSION = OLDEST_VERSION + CHANGES.length;
