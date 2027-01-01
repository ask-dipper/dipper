// Every table Dipper keeps in the stack's Postgres, as a new database gets them (update.ts). It is
// the schema as of change 71, so a database that came by way of the changes has the same one.
//
// Never edit it once it has shipped: add a change to changes.ts, which a new database also runs.

/** The change these tables already include. */
export const BASELINE_VERSION = 71;

const USAGE = [
  // What ran and who ran it, with no column for arguments, results, or text. The partial index
  // finds the apps a person opened, by the command that opens one.
  `CREATE TABLE usage_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL,
    command text NOT NULL,
    person text NOT NULL,
    surface text NOT NULL,
    app text,
    ms integer NOT NULL,
    ok boolean NOT NULL,
    activity jsonb
  )`,
  "CREATE INDEX usage_event_at ON usage_event (at)",
  "CREATE INDEX usage_event_opens ON usage_event (person, at) WHERE command = 'app.get' AND ok",
  // The daily totals name nobody, and their app is '' for calls that touched none.
  `CREATE TABLE usage_daily (
    day date NOT NULL,
    command text NOT NULL,
    surface text NOT NULL,
    app text NOT NULL DEFAULT '',
    calls integer NOT NULL,
    failures integer NOT NULL,
    people integer NOT NULL,
    requests integer,
    PRIMARY KEY (day, command, surface, app)
  )`,
  // What set off each attempt. It expires with the usage row (jobs/activity.ts).
  `CREATE TABLE usage_origin (
    id uuid PRIMARY KEY, at timestamptz NOT NULL, origin jsonb NOT NULL
  )`,
  "CREATE INDEX usage_origin_at ON usage_origin (at)",
  // Each agent run's AI model use and cost, with no column for what was said, and whether it was on
  // the server's own AI key (concept/models-and-usage.md#the-usage-ledger).
  `CREATE TABLE usage_ledger (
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
    cost_usd double precision NOT NULL,
    host_key boolean NOT NULL DEFAULT true
  )`,
  "CREATE INDEX usage_ledger_month ON usage_ledger (month)",
  "CREATE INDEX usage_ledger_conversation ON usage_ledger (conversation)",
];

const PEOPLE = [
  // A rating and the person's comment on it, naming the conversation without its words.
  `CREATE TABLE chat_feedback (
    person text NOT NULL,
    conversation text NOT NULL,
    answer integer NOT NULL,
    rating text NOT NULL,
    comment text,
    at timestamptz NOT NULL,
    PRIMARY KEY (person, conversation, answer)
  )`,
  // What the agent said the Cube model lacks, in the agent's words, not the person's.
  `CREATE TABLE chat_gap (
    conversation text NOT NULL,
    call text NOT NULL,
    person text NOT NULL,
    missing text NOT NULL,
    at timestamptz NOT NULL,
    PRIMARY KEY (conversation, call)
  )`,
  // How technical Dipper's words are with each person who chose (access/fluency.ts).
  "CREATE TABLE person_fluency (person text PRIMARY KEY, fluency text NOT NULL)",
  // Each person's Home. It contains no query results or chat messages.
  "CREATE TABLE home_desk (person text PRIMARY KEY, version integer NOT NULL, data jsonb NOT NULL)",
  // The news already sent to people's Inboxes (home/news-sent.ts).
  "CREATE TABLE news_sent (id text PRIMARY KEY)",
  // One shared body, with a private read and Done state for each recipient.
  "CREATE TABLE inbox_thread (id text PRIMARY KEY, version integer NOT NULL, body jsonb NOT NULL)",
  `CREATE TABLE inbox_member (
    thread text NOT NULL REFERENCES inbox_thread(id) ON DELETE CASCADE,
    person text NOT NULL,
    version integer NOT NULL,
    updated_at timestamptz NOT NULL,
    summary jsonb NOT NULL,
    unread boolean NOT NULL,
    done boolean NOT NULL,
    needs_answer boolean NOT NULL,
    discussion text,
    PRIMARY KEY (thread, person)
  )`,
  "CREATE INDEX inbox_person ON inbox_member (person, updated_at DESC)",
];

const CONNECTIONS = [
  // Each person's settings for MCP servers' tools (concept/mcp-servers.md).
  `CREATE TABLE mcp_choice (
    person text NOT NULL,
    server text NOT NULL,
    uses jsonb NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (person, server)
  )`,
  // Every sealed key and sign-in (concept/connections.md#the-keychain).
  `CREATE TABLE mcp_vault (
    server text NOT NULL,
    owner text NOT NULL,
    kind text NOT NULL,
    sealed text NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (server, owner, kind)
  )`,
  // Which functions each person lets change other tools without asking, until their code changes
  // (connections/approvals.ts).
  `CREATE TABLE function_approval (
    person text NOT NULL,
    function text NOT NULL,
    code text NOT NULL,
    change_limit integer NOT NULL,
    data_hours integer NOT NULL,
    at timestamptz NOT NULL,
    PRIMARY KEY (person, function)
  )`,
];

/**
 * Custom app per-user preferences and shared operational tables, in a schema separate from sign-in
 * (concept/custom-apps.md#persistence-privacy-and-safe-upgrades).
 */
const CUSTOM_APPS = [
  "CREATE SCHEMA custom_apps",
  `CREATE TABLE custom_apps.preference (
    app_id text NOT NULL,
    scope text NOT NULL,
    person text NOT NULL,
    pref_key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (app_id, scope, person, pref_key)
  )`,
  // kept_at says when a publish set a draft's record aside, and only records in the kept scope have
  // one. kept_for is who owned an app that was never published when its draft was discarded. No app
  // says who may see the records that draft held, so only this person and admins do.
  `CREATE TABLE custom_apps.record (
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
    kept_at timestamptz,
    kept_for text,
    PRIMARY KEY (app_id, scope, table_name, id)
  )`,
  `CREATE INDEX custom_app_record_lookup
    ON custom_apps.record (app_id, scope, table_name, updated_at DESC, id DESC)`,
  `CREATE INDEX custom_app_record_entity
    ON custom_apps.record (app_id, scope, table_name, entity_key) WHERE entity_key IS NOT NULL`,
  "CREATE INDEX custom_app_record_kept ON custom_apps.record (kept_at) WHERE scope = 'kept'",
];

const ROUTINES = [
  // Routines (concept/routines.md). One with a condition is an alert (concept/alerts.md). standing is
  // what a check's next run needs to know of its earlier ones, which are deleted after 90 days
  // (routines/checks/standing.ts).
  `CREATE TABLE routine (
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
    state text NOT NULL,
    paused_reason text,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    task jsonb,
    condition jsonb,
    channel text,
    standing jsonb
  )`,
  "CREATE INDEX routine_owner ON routine (owner)",
  "CREATE INDEX routine_conversation ON routine (conversation) WHERE conversation IS NOT NULL",
  // One history row per request, including turns that pause and resume.
  `CREATE TABLE routine_run (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    routine text NOT NULL REFERENCES routine (id) ON DELETE CASCADE,
    at timestamptz NOT NULL,
    outcome text NOT NULL,
    summary text,
    error text,
    conversation text,
    cost_usd double precision,
    request_id text,
    continuation jsonb
  )`,
  "CREATE INDEX routine_run_routine ON routine_run (routine, at)",
  "CREATE UNIQUE INDEX routine_run_request ON routine_run (routine, request_id)",
  "CREATE INDEX routine_run_waiting ON routine_run (conversation) WHERE outcome = 'waiting'",
  // When each scheduled pass last ran, and who is making one now (schedule/pass-store.ts).
  `CREATE TABLE schedule_pass (
    pass text PRIMARY KEY,
    started_at timestamptz NOT NULL,
    ended_at timestamptz,
    succeeded_at timestamptz,
    acted_at timestamptz,
    error text,
    error_at timestamptz
  )`,
  `CREATE TABLE schedule_lease (
    name text PRIMARY KEY, holder text NOT NULL, until timestamptz NOT NULL
  )`,
];

/** Work that waits, repeats or changes something, until the job table replaced it (tables/job-table.ts). */
const WORK = [
  `CREATE TABLE run (
    id text PRIMARY KEY, task text NOT NULL, input jsonb NOT NULL,
    person text NOT NULL, asked_by text NOT NULL, via text NOT NULL,
    origin text, parent text, step text,
    state text NOT NULL, due timestamptz, question jsonb, yes text, agreed text,
    change boolean NOT NULL, passed boolean NOT NULL, began boolean NOT NULL,
    stuck boolean NOT NULL, poked boolean NOT NULL,
    memo jsonb, result jsonb, error text, tries integer NOT NULL,
    holder text, lease timestamptz, created timestamptz NOT NULL, ended timestamptz,
    seq bigserial, title text, work jsonb, updated timestamptz NOT NULL
  )`,
  "CREATE INDEX run_due ON run (due, seq) WHERE state IN ('ready', 'waiting')",
  "CREATE INDEX run_lease ON run (lease) WHERE state = 'running'",
  "CREATE INDEX run_parent ON run (parent, seq) WHERE parent IS NOT NULL",
  "CREATE INDEX run_origin ON run (origin) WHERE origin IS NOT NULL",
  "CREATE INDEX run_ended ON run (ended) WHERE ended IS NOT NULL",
  "CREATE INDEX run_needs ON run (seq) WHERE stuck OR state = 'unknown'",
  "CREATE INDEX run_person_updated ON run (person, updated DESC, seq DESC) WHERE parent IS NULL",
];

/** One log of who did what (concept/measurement.md#the-action-log). */
const ACTION_LOG = [
  // Made under its first name, which its sequence and constraints still have in older databases.
  `CREATE TABLE run_log (
    seq bigserial PRIMARY KEY, run text NOT NULL, task text NOT NULL, person text NOT NULL,
    origin text, at timestamptz NOT NULL, what text NOT NULL, by text, via text NOT NULL,
    shown text, seen text, target text, because text, outcome text, error text,
    part_of text, details jsonb, body text
  )`,
  "ALTER TABLE run_log RENAME TO action_log",
  "CREATE INDEX action_log_run ON action_log (run, seq)",
  "CREATE INDEX action_log_origin ON action_log (origin) WHERE origin IS NOT NULL",
  // A command or a change begins once and ends once. Work, whose ids start r_, can begin again.
  `CREATE UNIQUE INDEX action_log_once ON action_log (run, (what = 'began'))
    WHERE left(run, 2) <> 'r_'`,
  // A line is never changed or deleted. Only words are ever cleared: those of work whose chat,
  // thread or routine was deleted, and, after a year, those sent to another tool with its answer.
  `CREATE FUNCTION action_log_keeps() RETURNS trigger LANGUAGE plpgsql AS $$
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
  `CREATE TRIGGER action_log_keeps BEFORE UPDATE OR DELETE ON action_log
    FOR EACH ROW EXECUTE FUNCTION action_log_keeps()`,
];

const OF_NOTE = "FOREIGN KEY (workspace, note) REFERENCES note (workspace, id)";
const OF_REVISION =
  "FOREIGN KEY (workspace, note, revision) REFERENCES note_revision (workspace, note, id)";

/**
 * Notes an older Dipper kept, which nothing reads now (concept/privacy-and-retention.md). Every key
 * starts with the workspace, so a row can't join another workspace's note.
 */
const NOTES = [
  // A note can correct one revision of another.
  `CREATE TABLE note (
    workspace uuid NOT NULL, id uuid NOT NULL, version integer NOT NULL,
    corrects_id uuid, corrects_revision uuid,
    PRIMARY KEY (workspace, id),
    CONSTRAINT correction_pair CHECK (
      (corrects_id IS NULL) = (corrects_revision IS NULL) AND corrects_id <> id)
  )`,
  `CREATE TABLE note_subject (
    workspace uuid NOT NULL, note uuid NOT NULL, kind text NOT NULL, id uuid NOT NULL,
    place integer NOT NULL, PRIMARY KEY (workspace, note, kind, id), ${OF_NOTE}
  )`,
  "CREATE INDEX note_subject_of ON note_subject (workspace, kind, id)",
  `CREATE TABLE note_revision (
    seq bigserial PRIMARY KEY, workspace uuid NOT NULL, note uuid NOT NULL, id uuid NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, base uuid,
    body jsonb NOT NULL,
    evidence jsonb CHECK (evidence IS NULL OR
      (jsonb_typeof(evidence) = 'array' AND jsonb_array_length(evidence) <= 20)),
    UNIQUE (workspace, note, id), ${OF_NOTE},
    FOREIGN KEY (workspace, note, base) REFERENCES note_revision (workspace, note, id)
  )`,
  `ALTER TABLE note ADD CONSTRAINT correction_target
    FOREIGN KEY (workspace, corrects_id, corrects_revision)
    REFERENCES note_revision (workspace, note, id)`,
  `CREATE INDEX note_corrections ON note (workspace, corrects_id, corrects_revision)
    WHERE corrects_id IS NOT NULL`,
  // The days sit beside the words so note erasure removes both.
  `CREATE INDEX note_revision_from ON note_revision
    (workspace, (coalesce(body #>> '{effective,from}', '')) COLLATE "C")`,
  `CREATE INDEX note_revision_to ON note_revision
    (workspace, (coalesce(body #>> '{effective,to}', '9999-12-31')) COLLATE "C")`,
  "CREATE INDEX note_revision_time ON note_revision (workspace, at)",
  // Each publication names its audit operation. Older databases hold some that don't.
  `CREATE TABLE note_action (
    seq bigserial PRIMARY KEY, workspace uuid NOT NULL, note uuid NOT NULL, what text NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, revision uuid NOT NULL,
    operation text, ${OF_NOTE}, ${OF_REVISION}
  )`,
  `ALTER TABLE note_action ADD CONSTRAINT note_action_requires_operation
    CHECK (operation IS NOT NULL) NOT VALID`,
  "CREATE INDEX note_action_of ON note_action (workspace, note, seq)",
  "CREATE UNIQUE INDEX note_action_operation ON note_action (workspace, operation)",
  "CREATE INDEX note_publication_time ON note_action (workspace, at)",
  // That one note replaced another. A note is replaced once.
  `CREATE TABLE note_supersession (
    workspace uuid NOT NULL, note uuid NOT NULL, revision uuid NOT NULL,
    by_note uuid NOT NULL CHECK (by_note <> note), by_revision uuid NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, operation text NOT NULL,
    PRIMARY KEY (workspace, note), UNIQUE (workspace, operation), ${OF_REVISION},
    FOREIGN KEY (workspace, by_note, by_revision) REFERENCES note_revision (workspace, note, id)
  )`,
  "CREATE INDEX note_supersession_by ON note_supersession (workspace, by_note)",
  // That a note was withdrawn from current answers. A note is withdrawn once.
  `CREATE TABLE note_withdrawal (
    workspace uuid NOT NULL, note uuid NOT NULL, revision uuid NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, operation text,
    PRIMARY KEY (workspace, note), ${OF_REVISION}
  )`,
  `CREATE UNIQUE INDEX note_withdrawal_operation
    ON note_withdrawal (workspace, operation) WHERE operation IS NOT NULL`,
  // An admin's erasure of a note's text, and whom the note was for, so what is left of it stays
  // closed to everyone else. Only a row here permits redacting note_revision in place.
  `CREATE TABLE note_erasure (
    workspace uuid NOT NULL, note uuid NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, operation text NOT NULL,
    audience jsonb,
    PRIMARY KEY (workspace, note), UNIQUE (workspace, operation), ${OF_NOTE}
  )`,
  `CREATE FUNCTION note_keeps() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'note' THEN
      IF to_jsonb(NEW) = to_jsonb(OLD) || jsonb_build_object('version', OLD.version + 1) THEN
        RETURN NEW;
      END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'note_revision' THEN
      IF to_jsonb(NEW) = to_jsonb(OLD) || jsonb_build_object('body', '{"text":""}'::jsonb, 'evidence', NULL)
        AND EXISTS (SELECT 1 FROM note_erasure e WHERE e.workspace = OLD.workspace AND e.note = OLD.note) THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'What a note recorded is never changed.';
  END $$`,
  ...[
    ...["note", "note_subject", "note_revision", "note_action"],
    ...["note_supersession", "note_withdrawal", "note_erasure"],
  ].map(
    (table) => `CREATE TRIGGER ${table}_keeps BEFORE UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION note_keeps()`,
  ),
];

/** Events an older Dipper kept, which nothing reads now (concept/privacy-and-retention.md). */
const EVENTS = [
  `CREATE TABLE business_event (
    id uuid PRIMARY KEY,
    slug text NOT NULL,
    version integer NOT NULL,
    removed boolean NOT NULL DEFAULT false
  )`,
  "CREATE UNIQUE INDEX business_event_slug ON business_event (slug) WHERE NOT removed",
  // document is a revision's Markdown. Null in a removal, and in revisions from before documents,
  // which are in body.
  `CREATE TABLE business_event_revision (
    seq bigserial PRIMARY KEY,
    event uuid NOT NULL REFERENCES business_event (id),
    revision uuid NOT NULL,
    slug text NOT NULL,
    removed boolean NOT NULL DEFAULT false,
    body jsonb,
    reporter_person uuid,
    reporter_email text NOT NULL,
    reported_at text NOT NULL,
    actor_person uuid,
    actor_email text NOT NULL,
    at timestamptz NOT NULL,
    operation text,
    document text,
    UNIQUE (event, revision)
  )`,
  "CREATE INDEX business_event_revision_of ON business_event_revision (event, seq DESC)",
  `CREATE INDEX business_event_start ON business_event_revision
    ((coalesce(body #>> '{dates,start}', '')) COLLATE "C")`,
  `CREATE INDEX business_event_end ON business_event_revision
    ((coalesce(body #>> '{dates,end}', body #>> '{dates,start}', '9999-12-31')) COLLATE "C")`,
  "CREATE INDEX business_event_time ON business_event_revision (at)",
];

export const BASELINE: readonly string[] = [
  ...USAGE,
  ...PEOPLE,
  ...CONNECTIONS,
  ...CUSTOM_APPS,
  ...ROUTINES,
  ...WORK,
  ...ACTION_LOG,
  ...NOTES,
  ...EVENTS,
];
