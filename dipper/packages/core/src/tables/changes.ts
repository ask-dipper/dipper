// Every change to the shape of Dipper's tables in the stack's Postgres, in order. Change n is the
// nth entry, and the web server applies the ones a database lacks as it starts, as stack.migrate
// does when asked (update.ts).
//
// Never edit a change once it has shipped: a database that already has it won't run it again. To
// add, rename, or retype a table, column, or index, add a change at the end.

import { filterHomeDates, importHome, type HomeDefaults } from "./home-upgrade.ts";
import {
  BRAND_DOCUMENTS,
  BRAND_TABLES,
  copyOldBrandContext,
  moveBrandToNote,
  type NoteHome,
} from "../brand-context.ts";
import type { SealedRow } from "../ai/saved-files.ts";
import type { Queries } from "../db/sql.ts";
import type { LegacyTerm } from "../terms/history.ts";
import { TERM_NOTES } from "./term-notes.ts";
import { CLOSE_REQUEST_RUNS } from "./request-removal.ts";
import { ORIGIN_TABLES } from "../tasks/activity.ts";
import type { Event } from "../events/event.ts";
import { copyOldEvents, EVENT_DOCUMENTS, EVENT_TABLES, SINGLE_EVENT_HOME } from "../events/sql.ts";
import {
  DELIVERED_SUGGESTIONS,
  DISCOVERY_TABLES,
  ERASE_PERSONAL,
  MEMORY_DOCUMENTS,
  MEMORY_TABLES,
  PATTERN_SUGGESTION_TABLES,
} from "./personal.ts";
import {
  NOTE_BRIEF,
  NOTE_ERASURE_AUDIENCES,
  NOTE_ERASURES,
  NOTE_OPERATIONS,
  NOTE_SUPERSESSIONS,
  NOTE_TABLES,
  NOTE_WITHDRAWALS,
} from "../notes/sql.ts";

/** What an update brings into the tables from the workspace's files. */
export interface Moved {
  readonly homeMetrics: HomeDefaults;
  /** AI keys an earlier Dipper kept in files, sealed for the keychain (ai/saved-files.ts). */
  readonly aiKeys: () => Promise<readonly SealedRow[]>;
  /** The text of the client repo's context.md, where an earlier Dipper kept the brand context. */
  readonly brandContext: () => Promise<string | undefined>;
  /** Who the workspace and its people are, for the notes the brand context and terms become. */
  readonly noteHome: () => Promise<NoteHome>;
  /** The events in the client repo's events.yaml, where an earlier Dipper kept them. */
  readonly events: () => Promise<readonly Event[] | undefined>;
  /** The terms in the client repo, where an earlier Dipper kept them, each with its versions. */
  readonly terms: () => Promise<readonly LegacyTerm[]>;
}

type Step = string | ((tx: Queries, moved: Moved) => Promise<void>);

/**
 * Records saved in a draft's previews are thrown away (concept/custom-apps.md), so none are kept
 * aside to restore, and nothing would read or delete those that were.
 */
export const DROP_KEPT_RECORDS: readonly Step[] = [
  "DELETE FROM custom_apps.record WHERE scope = 'kept'",
  "ALTER TABLE custom_apps.record DROP COLUMN kept_at, DROP COLUMN kept_for",
];

/** Change 1: the tables as they were when changes were first numbered. */
const TABLES = [
  // What ran and who ran it, with no column for arguments, results, or text. The partial index
  // finds the apps a person opened, by the command that opens one.
  `CREATE TABLE IF NOT EXISTS usage_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL,
    command text NOT NULL,
    person text NOT NULL,
    surface text NOT NULL,
    app text,
    ms integer NOT NULL,
    ok boolean NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS usage_event_at ON usage_event (at)`,
  `CREATE INDEX IF NOT EXISTS usage_event_opens ON usage_event (person, at)
    WHERE command = 'app.get' AND ok`,
  // The daily totals name nobody, and their app is '' for calls that touched none.
  `CREATE TABLE IF NOT EXISTS usage_daily (
    day date NOT NULL,
    command text NOT NULL,
    surface text NOT NULL,
    app text NOT NULL DEFAULT '',
    calls integer NOT NULL,
    failures integer NOT NULL,
    people integer NOT NULL,
    PRIMARY KEY (day, command, surface, app)
  )`,
  // Each agent run's AI model use and cost, with no column for what was said.
  `CREATE TABLE IF NOT EXISTS usage_ledger (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL,
    month text NOT NULL,
    person text NOT NULL,
    surface text NOT NULL,
    conversation text NOT NULL,
    model text NOT NULL,
    input_tokens bigint NOT NULL,
    output_tokens bigint NOT NULL,
    cache_read_tokens bigint NOT NULL,
    cache_write_tokens bigint NOT NULL,
    cost_usd double precision NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS usage_ledger_month ON usage_ledger (month)`,
  `CREATE INDEX IF NOT EXISTS usage_ledger_conversation ON usage_ledger (conversation)`,
  // Each person's pinned apps and hubs.
  `CREATE TABLE IF NOT EXISTS app_pin (
    person text NOT NULL,
    app text NOT NULL,
    pinned_at timestamptz NOT NULL,
    PRIMARY KEY (person, app)
  )`,
  // A rating and the person's comment on it, naming the conversation without its words.
  `CREATE TABLE IF NOT EXISTS chat_feedback (
    person text NOT NULL,
    conversation text NOT NULL,
    answer integer NOT NULL,
    rating text NOT NULL,
    comment text,
    at timestamptz NOT NULL,
    PRIMARY KEY (person, conversation, answer)
  )`,
  // What the agent said the Cube model lacks, in the agent's words, not the person's.
  `CREATE TABLE IF NOT EXISTS chat_gap (
    conversation text NOT NULL,
    call text NOT NULL,
    person text NOT NULL,
    missing text NOT NULL,
    at timestamptz NOT NULL,
    PRIMARY KEY (conversation, call)
  )`,
  // The metrics each person chose for their Home, one row a person.
  `CREATE TABLE IF NOT EXISTS home_metric (
    person text PRIMARY KEY,
    metrics text[] NOT NULL,
    chosen_at timestamptz NOT NULL
  )`,
  // The weeks or months each person chose for their Home's tiles.
  `CREATE TABLE IF NOT EXISTS home_range (
    person text PRIMARY KEY,
    unit text NOT NULL,
    count integer NOT NULL,
    current boolean NOT NULL,
    chosen_at timestamptz NOT NULL
  )`,
  // Alerts (concept/alerts.md). Their query and options are JSON, read back through the alert's
  // schema. Removing an alert removes its runs.
  `CREATE TABLE IF NOT EXISTS alert (
    id text PRIMARY KEY,
    owner text NOT NULL,
    name text NOT NULL,
    note text,
    query jsonb NOT NULL,
    check_sql text NOT NULL,
    schedule text NOT NULL,
    channel text NOT NULL,
    options jsonb NOT NULL,
    app text,
    state text NOT NULL,
    paused_reason text,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS alert_owner ON alert (owner)`,
  `CREATE TABLE IF NOT EXISTS alert_run (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    alert text NOT NULL REFERENCES alert (id) ON DELETE CASCADE,
    at timestamptz NOT NULL,
    outcome text NOT NULL,
    check_row jsonb,
    error text,
    sent boolean NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS alert_run_alert ON alert_run (alert, at)`,
];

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
const RETURN_WORKSPACE_ROUTINES: readonly Step[] = [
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

/** The changes, in order. Each keeps IF NOT EXISTS where a database made before numbering has it. */
export const CHANGES: readonly (readonly Step[])[] = [
  TABLES,
  // How far an alert run's data went.
  ["ALTER TABLE alert_run ADD COLUMN IF NOT EXISTS as_of text"],
  // Routines and their runs (concept/routines.md).
  [
    `CREATE TABLE IF NOT EXISTS routine (
      id text PRIMARY KEY,
      owner text NOT NULL,
      name text NOT NULL,
      kind text NOT NULL,
      schedule text,
      run_at timestamptz,
      prompt text,
      skill text,
      skill_inputs jsonb NOT NULL DEFAULT '{}'::jsonb,
      delivery text NOT NULL,
      conversation text,
      grants jsonb NOT NULL DEFAULT '[]'::jsonb,
      state text NOT NULL,
      paused_reason text,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS routine_owner ON routine (owner)`,
    `CREATE INDEX IF NOT EXISTS routine_conversation ON routine (conversation) WHERE conversation IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS routine_run (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      routine text NOT NULL REFERENCES routine (id) ON DELETE CASCADE,
      at timestamptz NOT NULL,
      outcome text NOT NULL,
      summary text,
      error text,
      conversation text,
      cost_usd double precision
    )`,
    `CREATE INDEX IF NOT EXISTS routine_run_routine ON routine_run (routine, at)`,
  ],
  // What each person did with Home's old list of things to do. Dropped below.
  [
    `CREATE TABLE IF NOT EXISTS home_offer (
      person text NOT NULL,
      thing text NOT NULL,
      state text NOT NULL,
      marked_at timestamptz NOT NULL,
      PRIMARY KEY (person, thing)
    )`,
  ],
  // One history row per request, including turns that pause and resume.
  [
    "ALTER TABLE routine_run ADD COLUMN IF NOT EXISTS request_id text",
    "ALTER TABLE routine_run ADD COLUMN IF NOT EXISTS continuation jsonb",
    "CREATE UNIQUE INDEX IF NOT EXISTS routine_run_request ON routine_run (routine, request_id)",
    "CREATE INDEX IF NOT EXISTS routine_run_waiting ON routine_run (conversation) WHERE outcome = 'waiting'",
  ],
  // Custom app per-user preferences and shared operational tables, in a schema separate from sign-in
  // (concept/custom-apps.md#persistence-privacy-and-safe-upgrades).
  [
    "CREATE SCHEMA IF NOT EXISTS custom_apps",
    `CREATE TABLE IF NOT EXISTS custom_apps.preference (
      app_id text NOT NULL,
      scope text NOT NULL,
      person text NOT NULL,
      pref_key text NOT NULL,
      value jsonb NOT NULL,
      updated_at timestamptz NOT NULL,
      PRIMARY KEY (app_id, scope, person, pref_key)
    )`,
    `CREATE TABLE IF NOT EXISTS custom_apps.record (
      app_id text NOT NULL,
      scope text NOT NULL,
      table_name text NOT NULL,
      id text NOT NULL,
      entity_key text,
      data jsonb NOT NULL,
      version integer NOT NULL DEFAULT 1,
      created_by text NOT NULL,
      created_at timestamptz NOT NULL,
      updated_by text NOT NULL,
      updated_at timestamptz NOT NULL,
      PRIMARY KEY (app_id, scope, table_name, id)
    )`,
    `CREATE INDEX IF NOT EXISTS custom_app_record_lookup
      ON custom_apps.record (app_id, scope, table_name, updated_at DESC, id DESC)`,
    `CREATE INDEX IF NOT EXISTS custom_app_record_entity
      ON custom_apps.record (app_id, scope, table_name, entity_key)
      WHERE entity_key IS NOT NULL`,
  ],
  // Each person's settings for MCP servers' tools, and the sealed keys and sign-ins for those
  // servers (concept/mcp-servers.md).
  [
    `CREATE TABLE IF NOT EXISTS mcp_choice (
      person text NOT NULL,
      server text NOT NULL,
      uses jsonb NOT NULL,
      updated_at timestamptz NOT NULL,
      PRIMARY KEY (person, server)
    )`,
    `CREATE TABLE IF NOT EXISTS mcp_vault (
      server text NOT NULL,
      owner text NOT NULL,
      kind text NOT NULL,
      sealed text NOT NULL,
      updated_at timestamptz NOT NULL,
      PRIMARY KEY (server, owner, kind)
    )`,
  ],
  // Whether a run's use was on the server's own AI key. Rows from before anyone could enter
  // another were (concept/models-and-usage.md#the-usage-ledger).
  ["ALTER TABLE usage_ledger ADD COLUMN IF NOT EXISTS host_key boolean NOT NULL DEFAULT true"],
  // When each scheduled pass last ran, and who is making one now (schedule/pass-store.ts).
  [
    `CREATE TABLE IF NOT EXISTS schedule_pass (
      pass text PRIMARY KEY,
      started_at timestamptz NOT NULL,
      ended_at timestamptz,
      succeeded_at timestamptz,
      acted_at timestamptz,
      error text,
      error_at timestamptz
    )`,
    `CREATE TABLE IF NOT EXISTS schedule_lease (
      name text PRIMARY KEY,
      holder text NOT NULL,
      until timestamptz NOT NULL
    )`,
  ],
  // Home's arrangement and daily greeting. Neither contains any query results or chat messages.
  [
    `CREATE TABLE IF NOT EXISTS home_desk (
      person text PRIMARY KEY,
      version integer NOT NULL,
      data jsonb NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS home_greeting (
      person text PRIMARY KEY,
      day date NOT NULL
    )`,
  ],
  // All Home reads and writes now use the same layout. Keep any desktop already saved.
  [
    async (tx, { homeMetrics }) => importHome(tx, homeMetrics),
    "DROP TABLE IF EXISTS app_pin, home_metric, home_range",
  ],
  // One shared body, with a private read and Done state for each recipient.
  [
    `CREATE TABLE IF NOT EXISTS inbox_thread (
      id text PRIMARY KEY,
      version integer NOT NULL,
      body jsonb NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS inbox_member (
      thread text NOT NULL REFERENCES inbox_thread(id) ON DELETE CASCADE,
      person text NOT NULL,
      version integer NOT NULL,
      updated_at timestamptz NOT NULL,
      summary jsonb NOT NULL,
      unread boolean NOT NULL,
      done boolean NOT NULL,
      needs_answer boolean NOT NULL,
      discussion text,
      PRIMARY KEY (thread,person)
    )`,
    "CREATE INDEX IF NOT EXISTS inbox_person ON inbox_member(person,updated_at DESC)",
    `CREATE TABLE IF NOT EXISTS inbox_permission (
      owner text NOT NULL, id text NOT NULL, grant_body jsonb NOT NULL,
      PRIMARY KEY (owner,id)
    )`,
    "ALTER TABLE routine ADD COLUMN IF NOT EXISTS senders jsonb",
    `CREATE TABLE IF NOT EXISTS inbox_trigger (
      routine text NOT NULL REFERENCES routine(id) ON DELETE CASCADE,
      thread text NOT NULL REFERENCES inbox_thread(id) ON DELETE CASCADE,
      message text NOT NULL,
      sender text NOT NULL,
      position bigserial,
      PRIMARY KEY (routine,message)
    )`,
    "CREATE INDEX IF NOT EXISTS inbox_trigger_order ON inbox_trigger(routine,position)",
  ],
  // Home has no metric shortcuts. A folder that held nothing else goes with them.
  [
    `UPDATE home_desk SET version = version + 1, data = jsonb_set(data, '{layout,items}', (
      SELECT coalesce(jsonb_agg(
        CASE WHEN item->>'kind' = 'folder' THEN jsonb_set(item, '{inside}',
          jsonb_path_query_array(item, '$.inside[*] ? (@.kind != "metric")')) ELSE item END
        ORDER BY place), '[]'::jsonb)
      FROM jsonb_array_elements(data->'layout'->'items') WITH ORDINALITY AS tile(item, place)
      WHERE item->>'kind' <> 'metric' AND (item->>'kind' <> 'folder' OR item->'inside' = '[]'::jsonb
        OR jsonb_path_exists(item, '$.inside[*] ? (@.kind != "metric")'))
    ))
    WHERE jsonb_path_exists(data, '$.layout.items[*] ? (@.kind == "metric")')
      OR jsonb_path_exists(data, '$.layout.items[*].inside[*] ? (@.kind == "metric")')`,
  ],
  // Work that waits, repeats or changes something (kernel/schema.ts), and what happened to it. A line
  // of the log is never changed or deleted. Its words go when a person deletes what it came from.
  [
    `CREATE TABLE IF NOT EXISTS run (
      id text PRIMARY KEY, task text NOT NULL, input jsonb NOT NULL,
      person text NOT NULL, asked_by text NOT NULL, via text NOT NULL,
      origin text, parent text, step text,
      state text NOT NULL, due timestamptz, question jsonb, yes text, agreed text,
      change boolean NOT NULL, passed boolean NOT NULL, began boolean NOT NULL,
      stuck boolean NOT NULL, poked boolean NOT NULL,
      memo jsonb, result jsonb, error text, tries integer NOT NULL,
      holder text, lease timestamptz, created timestamptz NOT NULL, ended timestamptz,
      seq bigserial
    )`,
    "CREATE INDEX IF NOT EXISTS run_due ON run (due, seq) WHERE state IN ('ready', 'waiting')",
    "CREATE INDEX IF NOT EXISTS run_lease ON run (lease) WHERE state = 'running'",
    "CREATE INDEX IF NOT EXISTS run_parent ON run (parent, seq) WHERE parent IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS run_origin ON run (origin) WHERE origin IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS run_ended ON run (ended) WHERE ended IS NOT NULL",
    `CREATE TABLE IF NOT EXISTS run_log (
      seq bigserial PRIMARY KEY, run text NOT NULL, task text NOT NULL, person text NOT NULL,
      origin text, at timestamptz NOT NULL, what text NOT NULL, by text, via text NOT NULL,
      shown text, seen text, target text, because text, outcome text, error text
    )`,
    "CREATE INDEX IF NOT EXISTS run_log_run ON run_log (run, seq)",
    "CREATE INDEX IF NOT EXISTS run_log_origin ON run_log (origin) WHERE origin IS NOT NULL",
    `CREATE OR REPLACE FUNCTION run_log_keeps() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'UPDATE' AND NEW.shown IS NULL AND NEW.target IS NULL AND NEW.error IS NULL
        AND to_jsonb(NEW) - '{shown,target,error}'::text[]
          = to_jsonb(OLD) - '{shown,target,error}'::text[] THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'The log of work is never changed.';
    END $$`,
    `CREATE OR REPLACE TRIGGER run_log_keeps BEFORE UPDATE OR DELETE ON run_log
      FOR EACH ROW EXECUTE FUNCTION run_log_keeps()`,
  ],
  // Routines' runs are the kernel's (routines/history.ts). Theirs are copied and left where they
  // were. One that waits goes on waiting, and is looked at when a turn in its conversation ends.
  [
    `INSERT INTO run (id, task, input, person, asked_by, via, origin, state, due, change, passed,
        began, stuck, poked, memo, result, tries, created, ended)
      SELECT 'r_' || coalesce(r.request_id, 'routine:' || r.routine || ':run:' || r.id),
        'command:routine.run', jsonb_build_object('routine', r.routine, 'at', said.at),
        o.owner, o.owner, 'clock', 'routine:' || r.routine,
        CASE WHEN said.waits THEN 'waiting' ELSE 'done' END, CASE WHEN said.waits THEN r.at END,
        false, true, false, false, false,
        CASE WHEN said.waits THEN jsonb_build_object('conversation', r.conversation,
          'waiting', true, 'questionId', r.continuation->'questionId', 'costUsd', r.cost_usd,
          'turn', r.continuation - 'questionId') END,
        CASE WHEN NOT said.waits THEN jsonb_build_object('at', said.at, 'outcome', r.outcome,
          'summary', r.summary, 'error', r.error, 'conversation', r.conversation,
          'costUsd', r.cost_usd) END,
        0, r.at, CASE WHEN NOT said.waits THEN r.at END
      FROM routine_run r JOIN routine o ON o.id = r.routine CROSS JOIN LATERAL (SELECT
        to_char(r.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at,
        r.outcome = 'waiting' AND r.continuation IS NOT NULL AND r.conversation IS NOT NULL AS waits
      ) said
      ORDER BY r.at, r.id
      ON CONFLICT (id) DO NOTHING`,
  ],
  // Do not discard a pending approval or an interrupted operation during upgrade.
  [
    `DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM run WHERE (origin LIKE 'inbox:%' OR
          (task = 'command:routine.run' AND input ? 'message'))
          AND state NOT IN ('done','failed','stopped')) THEN
        RAISE EXCEPTION 'Finish, settle or cancel outstanding Inbox and message-triggered work before upgrading.';
      END IF;
    END $$`,
    "DROP TABLE IF EXISTS inbox_trigger, inbox_permission",
    "DELETE FROM inbox_thread WHERE body->>'source' = 'message'",
    `UPDATE routine SET state='paused', paused_reason='Message triggers were removed. Choose a schedule.'
       WHERE jsonb_typeof(senders) = 'array'`,
    "UPDATE inbox_thread SET body = body - 'participants'",
    "UPDATE inbox_member SET summary = summary - 'participants'",
    "ALTER TABLE routine DROP COLUMN senders",
  ],
  // A note that a person wrote with an answer goes with the log's other words.
  [
    `CREATE OR REPLACE FUNCTION run_log_keeps() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'UPDATE' AND NEW.shown IS NULL AND NEW.target IS NULL AND NEW.error IS NULL
        AND (NEW.because IS NOT DISTINCT FROM OLD.because
          OR NEW.because IS NULL AND OLD.what IN ('agreed', 'declined', 'settled'))
        AND to_jsonb(NEW) - '{shown,target,error,because}'::text[]
          = to_jsonb(OLD) - '{shown,target,error,because}'::text[] THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'The log of work is never changed.';
    END $$`,
  ],
  // A routine can run a task in place of a prompt or a skill (concept/routines.md).
  ["ALTER TABLE routine ADD COLUMN IF NOT EXISTS task jsonb"],
  // Alerts' runs are the kernel's too (alerts/history.ts). Theirs are copied, so an alert still
  // knows what its owner was told, and left where they were.
  [
    `INSERT INTO run (id, task, input, person, asked_by, via, origin, state, change, passed, began,
        stuck, poked, result, tries, created, ended)
      SELECT 'r_alert:' || r.alert || ':run:' || r.id, 'command:alert.run',
        jsonb_build_object('alert', r.alert, 'at', said.at), o.owner, o.owner, 'clock',
        'alert:' || r.alert, 'done', false, true, false, false, false,
        jsonb_build_object('stopped', NULL, 'message', r.sent, 'run', jsonb_build_object(
          'at', said.at, 'outcome', r.outcome, 'row', r.check_row, 'asOf', r.as_of,
          'error', r.error, 'sent', r.sent)),
        0, r.at, r.at
      FROM alert_run r JOIN alert o ON o.id = r.alert CROSS JOIN LATERAL (SELECT
        to_char(r.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at
      ) said
      ORDER BY r.at, r.id
      ON CONFLICT (id) DO NOTHING`,
    "CREATE INDEX IF NOT EXISTS run_needs ON run (seq) WHERE stuck OR state = 'unknown'",
  ],
  // An alert that turns true can start a routine (concept/routines.md#schedule-and-guardrails).
  ["ALTER TABLE routine ADD COLUMN IF NOT EXISTS alert text"],
  // Home's steps are done by what Dipper keeps, so nobody marks one (commands/home-steps.ts).
  ["DROP TABLE IF EXISTS home_offer"],
  // What functions changed in other tools (concept/connections.md#the-record).
  [
    `CREATE TABLE IF NOT EXISTS outside_change (
      seq bigserial PRIMARY KEY, id text NOT NULL UNIQUE, at timestamptz NOT NULL,
      person text NOT NULL, function text NOT NULL, connection text NOT NULL,
      request text NOT NULL, state text NOT NULL, status integer, answer text
    )`,
  ],
  // AI keys are in the keychain with every other key (concept/connections.md#the-keychain).
  [
    async (tx, { aiKeys }) => {
      for (const { row, sealed } of await aiKeys()) {
        await tx.query(
          `INSERT INTO mcp_vault (server, owner, kind, sealed, updated_at)
            VALUES ($1, $2, $3, $4, now()) ON CONFLICT DO NOTHING`,
          [row.server, row.owner, row.kind, sealed],
        );
      }
    },
  ],
  // Home's dates are any date filter an app takes (home/range.ts).
  [filterHomeDates],
  // How technical Dipper's words are with each person who chose (access/fluency.ts).
  ["CREATE TABLE IF NOT EXISTS person_fluency (person text PRIMARY KEY, fluency text NOT NULL)"],
  // Home's bird takes one cell (home/grid.ts). It stays where it stood: low and centered in its old box.
  [
    `UPDATE home_desk SET version = version + 1, data = jsonb_set(data, '{layout,items}', (
      SELECT jsonb_agg(
        CASE WHEN item->>'kind' = 'bird' THEN item || jsonb_build_object(
          'x', (item->>'x')::int + ((item->>'w')::int - 1) / 2,
          'y', (item->>'y')::int + (item->>'h')::int - 1, 'w', 1, 'h', 1) ELSE item END
        ORDER BY place)
      FROM jsonb_array_elements(data->'layout'->'items') WITH ORDINALITY AS tile(item, place)
    ))
    WHERE jsonb_path_exists(data, '$.layout.items[*] ? (@.kind == "bird" && (@.w > 1 || @.h > 1))')`,
  ],
  // Attempt attribution expires with the usage row. Never backfill a historical origin.
  [
    "ALTER TABLE usage_event ADD COLUMN IF NOT EXISTS activity jsonb",
    "ALTER TABLE usage_daily ADD COLUMN IF NOT EXISTS requests integer",
    ...ORIGIN_TABLES,
    `CREATE TABLE IF NOT EXISTS audit_action (
      operation text PRIMARY KEY, command text NOT NULL, person text NOT NULL,
      surface text NOT NULL, at text NOT NULL, finished text,
      outcome text NOT NULL DEFAULT 'authorized'
        CHECK (outcome IN ('authorized','succeeded','failed','aborted','unknown'))
    )`,
    "CREATE INDEX IF NOT EXISTS audit_newest ON audit_action(at,operation)",
  ],
  // Durable notes and their history (concept/business-context.md#notes).
  NOTE_TABLES,
  // Which audit operation published each note.
  NOTE_OPERATIONS,
  // Keep older publications as they are, but refuse an old CLI's unlinked insert from now on.
  [
    `ALTER TABLE note_action
      DROP CONSTRAINT IF EXISTS note_action_requires_operation,
      ADD CONSTRAINT note_action_requires_operation CHECK (operation IS NOT NULL) NOT VALID`,
  ],
  // Content-free details of guarded actions. Older actions have none.
  ["ALTER TABLE audit_action ADD COLUMN IF NOT EXISTS metadata jsonb"],
  // Optional citations are covered by the same no-rewrite trigger as the text.
  [
    `ALTER TABLE note_revision ADD COLUMN IF NOT EXISTS evidence jsonb
    CHECK (evidence IS NULL OR (jsonb_typeof(evidence) = 'array' AND jsonb_array_length(evidence) <= 20))`,
  ],
  // One fixed correction target for the lifetime of a note. note_keeps already
  // refuses every change except incrementing version, including to these columns.
  [
    `ALTER TABLE note ADD COLUMN IF NOT EXISTS corrects_id uuid,
      ADD COLUMN IF NOT EXISTS corrects_revision uuid`,
    `ALTER TABLE note DROP CONSTRAINT IF EXISTS correction_target,
      DROP CONSTRAINT IF EXISTS correction_pair,
      ADD CONSTRAINT correction_pair CHECK ((corrects_id IS NULL) = (corrects_revision IS NULL) AND corrects_id <> id),
      ADD CONSTRAINT correction_target FOREIGN KEY (workspace, corrects_id, corrects_revision)
       REFERENCES note_revision (workspace,note,id)`,
    `CREATE INDEX IF NOT EXISTS note_corrections ON note (workspace,corrects_id,corrects_revision) WHERE corrects_id IS NOT NULL`,
  ],
  // Which note replaced another (concept/business-context.md#notes).
  NOTE_SUPERSESSIONS,
  // Notes withdrawn from current answers while keeping permitted history.
  NOTE_WITHDRAWALS,
  // Admin erasure of note text across revisions, leaving a content-free record.
  NOTE_ERASURES,
  // Structured business events and single-authority markers.
  EVENT_TABLES,
  // Published workspace note revisions pinned to the company brief.
  NOTE_BRIEF,
  // Personal consent switches and 90-day routine suggestions.
  DISCOVERY_TABLES,
  // Private, correctable, forgettable personal preferences and do-not-learn blocks.
  MEMORY_TABLES,
  // Generalized 90-day pattern suggestions (skills and routines) keyed by pattern_key.
  PATTERN_SUGGESTION_TABLES,
  // Retire the Home bird without reflowing other tiles or invalidating unrelated layouts.
  [
    `UPDATE home_desk SET version = version + 1, data = jsonb_set(data, '{layout,items}', (
      SELECT coalesce(jsonb_agg(item ORDER BY place), '[]'::jsonb)
      FROM jsonb_array_elements(data->'layout'->'items') WITH ORDINALITY AS tile(item, place)
      WHERE item->>'kind' IS DISTINCT FROM 'bird'
    ))
    WHERE jsonb_path_exists(data, '$.layout.items[*] ? (@.kind == "bird")')`,
    "DROP TABLE IF EXISTS home_greeting",
  ],
  // Skill proposals become ordinary requests to run skill.publish. Allow reads the target again.
  [
    `UPDATE inbox_thread SET body = jsonb_set(body, '{messages}', jsonb_build_array(
      (body#>'{messages,0}') - 'question' || jsonb_build_object(
        'id', id, 'author', 'Dipper', 'text', 'Approval requested',
        'request', (body#>'{messages,0,request}') || jsonb_build_object(
          'commands', jsonb_build_array(jsonb_build_object('command', 'skill.publish',
            'input', jsonb_build_object('skill', skill->'skill', 'text', skill->'text'))),
          'description', 'Publish a skill · ' || (skill->>'skill'),
          'details', skill->>'text'))))
    FROM (SELECT id AS proposal, (body#>>'{messages,0,request,details}')::jsonb AS skill
      FROM inbox_thread WHERE id LIKE 'skill-proposal:%') AS proposed
    WHERE id = proposal`,
    `UPDATE inbox_member SET needs_answer = false FROM inbox_thread
    WHERE id = thread AND id LIKE 'skill-proposal:%'
      AND (person <> body#>>'{messages,0,request,to}'
        OR body#>>'{messages,0,request,state}' = 'declined')`,
  ],
  // Who handed a routine to the workspace, and whose sign-ins it reads with.
  ["ALTER TABLE routine ADD COLUMN IF NOT EXISTS workspace jsonb"],
  // One home for the brand context, which was the file context.md. No release pinned notes to it.
  [
    ...BRAND_TABLES,
    async (tx, { brandContext }) => copyOldBrandContext(tx, await brandContext()),
    "DROP TABLE IF EXISTS brief_entry",
    "DELETE FROM content_authority WHERE kind = 'brief'",
  ],
  // An alert is a routine that holds a check (concept/alerts.md). Each keeps its ID, so a link to it
  // still opens, and its runs, so its owner isn't told again of what they were told. A routine that
  // an alert started takes a copy of that alert's check and its runs, and counts as changed now, so
  // nothing the alert found before starts it.
  [
    "ALTER TABLE routine ADD COLUMN IF NOT EXISTS condition jsonb",
    `UPDATE routine r SET condition = jsonb_build_object('query', a.query, 'sql', a.check_sql,
        'channel', a.channel, 'note', a.note, 'options', a.options, 'app', a.app),
        schedule = a.schedule, updated_at = greatest(now(), r.updated_at)
      FROM alert a WHERE a.id = r.alert`,
    `UPDATE routine SET state = 'paused', paused_reason = 'The alert that started it was removed.',
        schedule = '0 9 * * *'
      WHERE alert IS NOT NULL AND condition IS NULL AND state <> 'completed'`,
    `INSERT INTO run (id, task, input, person, asked_by, via, origin, state, change, passed, began,
        stuck, poked, result, tries, created, ended)
      SELECT 'r_check:' || r.id || ':' || run.id, 'command:routine.check',
        jsonb_build_object('routine', r.id, 'at', run.input->'at'), r.owner, r.owner, 'clock',
        'routine:' || r.id, run.state, false, true, false, false, false, run.result, 0,
        run.created, run.ended
      FROM routine r JOIN run ON run.origin = 'alert:' || r.alert
      WHERE run.task = 'command:alert.run' AND run.state = 'done'
        AND jsonb_typeof(run.input) = 'object'
      ORDER BY run.seq
      ON CONFLICT (id) DO NOTHING`,
    `UPDATE run SET task = 'command:routine.check', origin = 'routine:' || substr(origin, 7),
        input = CASE WHEN jsonb_typeof(input) = 'object' THEN jsonb_strip_nulls(jsonb_build_object(
          'routine', input->'alert', 'at', input->'at', 'manual', input->'asked')) ELSE input END
      WHERE task = 'command:alert.run' AND origin LIKE 'alert:%'`,
    `INSERT INTO routine (id, owner, name, kind, schedule, condition, skill_inputs, delivery, grants,
        state, paused_reason, created_at, updated_at)
      SELECT id, owner, name, 'recurring', schedule, jsonb_build_object('query', query,
          'sql', check_sql, 'channel', channel, 'note', note, 'options', options, 'app', app),
        '{}', 'always', '[]', CASE state WHEN 'expired' THEN 'completed' ELSE state END,
        paused_reason, created_at, updated_at
      FROM alert`,
    "ALTER TABLE routine DROP COLUMN IF EXISTS alert",
    "DROP TABLE IF EXISTS alert_run, alert",
    "UPDATE schedule_pass SET pass = 'checks' WHERE pass = 'alerts'",
  ],
  // One log of who did what (concept/measurement.md#the-action-log). The work log takes in the audit's
  // actions and the changes in other tools. The update undoes itself unless every one arrives.
  [
    "ALTER TABLE run_log RENAME TO action_log",
    "ALTER INDEX run_log_run RENAME TO action_log_run",
    "ALTER INDEX run_log_origin RENAME TO action_log_origin",
    "ALTER TABLE action_log ADD COLUMN part_of text, ADD COLUMN details jsonb",
    // A command or a change begins once and ends once. Work, whose ids start r_, can begin again.
    `CREATE UNIQUE INDEX action_log_once ON action_log (run, (what = 'began'))
      WHERE left(run, 2) <> 'r_'`,
    `INSERT INTO action_log (run, task, person, by, via, at, what, details)
      SELECT a.operation, 'command:' || a.command, a.person, a.person, a.surface, line.at::timestamptz,
        line.what, CASE WHEN line.what = 'began' THEN a.metadata END
      FROM audit_action a CROSS JOIN LATERAL (VALUES (1, a.at, 'began'), (2, a.finished,
        CASE a.outcome WHEN 'succeeded' THEN 'done' WHEN 'aborted' THEN 'stopped' ELSE a.outcome END)
      ) AS line(place, at, what)
      WHERE line.what <> 'authorized' ORDER BY a.at, a.operation, line.place`,
    `INSERT INTO action_log (run, task, person, by, via, at, what, shown, outcome, details)
      SELECT c.id, 'function:' || c.function, c.person, c.person, 'work', c.at, line.what,
        CASE WHEN line.place = 1 THEN c.request END, CASE WHEN line.place = 2 THEN c.answer END,
        CASE WHEN line.place = 1 THEN jsonb_build_object('connection', c.connection)
          ELSE jsonb_build_object('status', c.status) END
      FROM outside_change c CROSS JOIN LATERAL (VALUES (1, 'began'), (2,
        CASE c.state WHEN 'made' THEN 'done' WHEN 'refused' THEN 'failed' ELSE 'unknown' END)
      ) AS line(place, what)
      ORDER BY c.seq, line.place`,
    `DO $$ BEGIN
      IF (SELECT count(*) FROM action_log WHERE left(run, 2) <> 'r_' AND what = 'began')
          <> (SELECT count(*) FROM audit_action) + (SELECT count(*) FROM outside_change)
        OR (SELECT count(*) FROM action_log WHERE left(run, 2) <> 'r_' AND what <> 'began')
          <> (SELECT count(*) FROM audit_action WHERE outcome <> 'authorized')
            + (SELECT count(*) FROM outside_change) THEN
        RAISE EXCEPTION 'Not every action reached the new log. Nothing was changed.';
      END IF;
    END $$`,
    "DROP TABLE audit_action, outside_change",
    // Only words are ever cleared: those of work whose chat, thread or routine was deleted, and,
    // after a year, those sent to another tool with its answer.
    `CREATE FUNCTION action_log_keeps() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE words text[] := CASE WHEN left(OLD.run, 2) <> 'r_' THEN '{shown,outcome}'
      WHEN OLD.what IN ('agreed', 'declined', 'settled') THEN '{shown,target,error,because}'
      ELSE '{shown,target,error}' END;
    BEGIN
      IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - words = to_jsonb(OLD) - words
        AND NOT EXISTS (SELECT 1 FROM unnest(words) AS word WHERE to_jsonb(NEW)->>word IS NOT NULL)
      THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'The log is never changed.';
    END $$`,
    "DROP TRIGGER run_log_keeps ON action_log",
    "DROP FUNCTION run_log_keeps()",
    `CREATE TRIGGER action_log_keeps BEFORE UPDATE OR DELETE ON action_log
      FOR EACH ROW EXECUTE FUNCTION action_log_keeps()`,
  ],
  // Delivery channel (inbox, email, both) on every routine, not only checks.
  ["ALTER TABLE routine ADD COLUMN IF NOT EXISTS channel text"],
  // Long-running runs: title, structured working state, updated timestamp, and markdown log notes.
  [
    `ALTER TABLE run ADD COLUMN IF NOT EXISTS title text,
      ADD COLUMN IF NOT EXISTS work jsonb,
      ADD COLUMN IF NOT EXISTS updated timestamptz`,
    "UPDATE run SET updated = coalesce(ended, created) WHERE updated IS NULL",
    "ALTER TABLE run ALTER COLUMN updated SET NOT NULL",
    "CREATE INDEX IF NOT EXISTS run_person_updated ON run (person, updated DESC, seq DESC) WHERE parent IS NULL",
    "ALTER TABLE action_log ADD COLUMN IF NOT EXISTS body text",
    `CREATE OR REPLACE FUNCTION action_log_keeps() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE words text[] := CASE WHEN left(OLD.run, 2) <> 'r_' THEN '{shown,outcome}'
      WHEN OLD.what IN ('agreed', 'declined', 'settled') THEN '{shown,target,error,because,body}'
      ELSE '{shown,target,error,body}' END;
    BEGIN
      IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - words = to_jsonb(OLD) - words
        AND NOT EXISTS (SELECT 1 FROM unnest(words) AS word WHERE to_jsonb(NEW)->>word IS NOT NULL)
      THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'The log is never changed.';
    END $$`,
  ],
  // The news already sent to people's Inboxes (home/news-sent.ts).
  ["CREATE TABLE news_sent (id text PRIMARY KEY)"],
  // Each person's phone Pulse choices: synced with desktop Home by default, or custom metrics.
  [
    `CREATE TABLE IF NOT EXISTS pulse_choice (
      person text PRIMARY KEY,
      mode text NOT NULL,
      period text NOT NULL,
      metrics text[],
      updated_at timestamptz NOT NULL
    )`,
  ],
  // One home for business events, which were in events.yaml or imported via content_authority.
  [
    ...SINGLE_EVENT_HOME,
    async (tx, { events }) => copyOldEvents(tx, await events()),
    "DROP TABLE IF EXISTS content_authority",
  ],
  // Mark taken repeated-work offers separately from declined ones so the agent can still read them.
  ["ALTER TABLE pattern_suggestion ADD COLUMN IF NOT EXISTS taken_at timestamptz"],
  // When a publish set a custom app's draft record aside. Only records in the kept scope have one.
  [
    "ALTER TABLE custom_apps.record ADD COLUMN IF NOT EXISTS kept_at timestamptz",
    `CREATE INDEX IF NOT EXISTS custom_app_record_kept
      ON custom_apps.record (kept_at) WHERE scope = 'kept'`,
  ],
  // What a check's next run needs to know of its earlier ones, which are deleted after 90 days
  // (routines/checks/standing.ts).
  ["ALTER TABLE routine ADD COLUMN IF NOT EXISTS standing jsonb"],
  // Who owned an app that was never published when its draft was discarded. No app says who may see
  // the records that draft held, so only this person and admins do.
  ["ALTER TABLE custom_apps.record ADD COLUMN IF NOT EXISTS kept_for text"],
  // Suggestions reach the Inbox, so each keeps what it proposes and which version of it.
  DELIVERED_SUGGESTIONS,
  // Events, the brand context, and preferences as Markdown documents. Rows from before keep none.
  EVENT_DOCUMENTS,
  BRAND_DOCUMENTS,
  MEMORY_DOCUMENTS,
  // Index the same bounds on legacy and new revisions, without rewriting old rows. The days
  // sit beside the words so note erasure removes both. Preference indexes remain owner-only.
  [
    `CREATE INDEX note_revision_from ON note_revision
      (workspace, (coalesce(body #>> '{effective,from}', '')) COLLATE "C")`,
    `CREATE INDEX note_revision_to ON note_revision
      (workspace, (coalesce(body #>> '{effective,to}', '9999-12-31')) COLLATE "C")`,
    "CREATE INDEX note_revision_time ON note_revision (workspace, at)",
    "CREATE INDEX note_publication_time ON note_action (workspace, at)",
    `CREATE INDEX business_event_start ON business_event_revision
      ((coalesce(body #>> '{dates,start}', '')) COLLATE "C")`,
    `CREATE INDEX business_event_end ON business_event_revision
      ((coalesce(body #>> '{dates,end}', body #>> '{dates,start}', '9999-12-31')) COLLATE "C")`,
    "CREATE INDEX business_event_time ON business_event_revision (at)",
    "CREATE INDEX brand_context_time ON brand_context (at)",
    "CREATE INDEX personal_preference_time ON personal_preference_revision (workspace, person, at)",
  ],
  // Which functions each person lets change other tools without asking, until their code changes
  // (connections/approvals.ts).
  [
    `CREATE TABLE IF NOT EXISTS function_approval (
      person text NOT NULL,
      function text NOT NULL,
      code text NOT NULL,
      change_limit integer NOT NULL,
      data_hours integer NOT NULL,
      at timestamptz NOT NULL,
      PRIMARY KEY (person, function)
    )`,
  ],
  // The brand context becomes a note that every conversation starts with, and has no other copy.
  [async (tx, { noteHome }) => moveBrandToNote(tx, noteHome), "DROP TABLE brand_context"],
  // Who an erased note was for, since erasing it clears the header that said so.
  NOTE_ERASURE_AUDIENCES,
  // Each term in the client repo becomes a note. Its file stays, and nothing reads it again.
  TERM_NOTES,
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
];
