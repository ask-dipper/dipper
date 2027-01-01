// The tables that held notes, events and the brand context, which Dipper no longer has
// (concept/privacy-and-retention.md#notes-and-events-from-an-older-dipper). The earlier changes
// still make them, as a database that lacks those changes runs each in turn. Nothing reads or
// writes them, and no change deletes what people wrote in them.

const OF_NOTE = "FOREIGN KEY (workspace, note) REFERENCES note (workspace, id)";

export const NOTE_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS note (
    workspace uuid NOT NULL, id uuid NOT NULL, version integer NOT NULL,
    PRIMARY KEY (workspace, id)
  )`,
  `CREATE TABLE IF NOT EXISTS note_subject (
    workspace uuid NOT NULL, note uuid NOT NULL, kind text NOT NULL, id uuid NOT NULL,
    place integer NOT NULL, PRIMARY KEY (workspace, note, kind, id), ${OF_NOTE}
  )`,
  "CREATE INDEX IF NOT EXISTS note_subject_of ON note_subject (workspace, kind, id)",
  `CREATE TABLE IF NOT EXISTS note_revision (
    seq bigserial PRIMARY KEY, workspace uuid NOT NULL, note uuid NOT NULL, id uuid NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, base uuid,
    body jsonb NOT NULL, UNIQUE (workspace, note, id), ${OF_NOTE},
    FOREIGN KEY (workspace, note, base) REFERENCES note_revision (workspace, note, id)
  )`,
  `CREATE TABLE IF NOT EXISTS note_action (
    seq bigserial PRIMARY KEY, workspace uuid NOT NULL, note uuid NOT NULL, what text NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, revision uuid NOT NULL,
    ${OF_NOTE},
    FOREIGN KEY (workspace, note, revision) REFERENCES note_revision (workspace, note, id)
  )`,
  "CREATE INDEX IF NOT EXISTS note_action_of ON note_action (workspace, note, seq)",
  `CREATE OR REPLACE FUNCTION note_keeps() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'note' THEN
      IF to_jsonb(NEW) = to_jsonb(OLD) || jsonb_build_object('version', OLD.version + 1) THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'What a note recorded is never changed.';
  END $$`,
  ...["note", "note_subject", "note_revision", "note_action"].map(
    (table) => `CREATE OR REPLACE TRIGGER ${table}_keeps BEFORE UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION note_keeps()`,
  ),
];

/** Ties each publication to its audit row. Added after the tables, so earlier rows have none. */
export const NOTE_OPERATIONS: string[] = [
  "ALTER TABLE note_action ADD COLUMN IF NOT EXISTS operation text",
  "CREATE UNIQUE INDEX IF NOT EXISTS note_action_operation ON note_action (workspace, operation)",
];

/** That one note replaced another. A note is replaced once, and note_keeps refuses any change. */
export const NOTE_SUPERSESSIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS note_supersession (
    workspace uuid NOT NULL, note uuid NOT NULL, revision uuid NOT NULL,
    by_note uuid NOT NULL CHECK (by_note <> note), by_revision uuid NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, operation text NOT NULL,
    PRIMARY KEY (workspace, note), UNIQUE (workspace, operation),
    FOREIGN KEY (workspace, note, revision) REFERENCES note_revision (workspace, note, id),
    FOREIGN KEY (workspace, by_note, by_revision) REFERENCES note_revision (workspace, note, id)
  )`,
  "CREATE INDEX IF NOT EXISTS note_supersession_by ON note_supersession (workspace, by_note)",
  `CREATE OR REPLACE TRIGGER note_supersession_keeps BEFORE UPDATE OR DELETE ON note_supersession
    FOR EACH ROW EXECUTE FUNCTION note_keeps()`,
];

/** That a note was withdrawn from current answers. A note is withdrawn once, and never rewritten. */
export const NOTE_WITHDRAWALS: string[] = [
  `CREATE TABLE IF NOT EXISTS note_withdrawal (
    workspace uuid NOT NULL, note uuid NOT NULL, revision uuid NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, operation text,
    PRIMARY KEY (workspace, note),
    FOREIGN KEY (workspace, note, revision) REFERENCES note_revision (workspace, note, id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS note_withdrawal_operation
    ON note_withdrawal (workspace, operation) WHERE operation IS NOT NULL`,
  `CREATE OR REPLACE TRIGGER note_withdrawal_keeps BEFORE UPDATE OR DELETE ON note_withdrawal
    FOR EACH ROW EXECUTE FUNCTION note_keeps()`,
];

/** Admin erasure of a note's text. Only a row here permits redacting note_revision in place. */
export const NOTE_ERASURES: string[] = [
  `CREATE TABLE IF NOT EXISTS note_erasure (
    workspace uuid NOT NULL, note uuid NOT NULL,
    person uuid NOT NULL, email text NOT NULL, at timestamptz NOT NULL, operation text NOT NULL,
    PRIMARY KEY (workspace, note), UNIQUE (workspace, operation),
    FOREIGN KEY (workspace, note) REFERENCES note (workspace, id)
  )`,
  `CREATE OR REPLACE FUNCTION note_keeps() RETURNS trigger LANGUAGE plpgsql AS $$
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
  `CREATE OR REPLACE TRIGGER note_erasure_keeps BEFORE UPDATE OR DELETE ON note_erasure
    FOR EACH ROW EXECUTE FUNCTION note_keeps()`,
];

/** Whom an erased note was for, so what is left of it stays closed to everyone else. */
export const NOTE_ERASURE_AUDIENCES: string[] = [
  "ALTER TABLE note_erasure ADD COLUMN IF NOT EXISTS audience jsonb",
];

/** Notes pinned to a company brief, which no release had. A later change drops it. */
export const NOTE_BRIEF: string[] = [
  `CREATE TABLE IF NOT EXISTS brief_entry (
    workspace uuid NOT NULL, note uuid NOT NULL, revision uuid NOT NULL,
    place integer NOT NULL, person uuid NOT NULL, email text NOT NULL,
    at timestamptz NOT NULL, operation text NOT NULL,
    PRIMARY KEY (workspace, note),
    FOREIGN KEY (workspace, note, revision) REFERENCES note_revision (workspace, note, id)
  )`,
];

/** The original tables created by an earlier schema change, kept for older databases to upgrade from. */
export const EVENT_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS content_authority (
    workspace uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('events', 'brief')),
    source_commit text,
    file_hash text NOT NULL,
    person uuid NOT NULL,
    email text NOT NULL,
    at timestamptz NOT NULL,
    PRIMARY KEY (workspace, kind)
  )`,
  `CREATE TABLE IF NOT EXISTS business_event (
    workspace uuid NOT NULL,
    id uuid NOT NULL,
    slug text NOT NULL,
    version integer NOT NULL,
    removed boolean NOT NULL DEFAULT false,
    PRIMARY KEY (workspace, id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS business_event_slug
    ON business_event (workspace, slug) WHERE NOT removed`,
  `CREATE TABLE IF NOT EXISTS business_event_revision (
    seq bigserial PRIMARY KEY,
    workspace uuid NOT NULL,
    event uuid NOT NULL,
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
    UNIQUE (workspace, event, revision),
    FOREIGN KEY (workspace, event) REFERENCES business_event (workspace, id)
  )`,
  `CREATE INDEX IF NOT EXISTS business_event_revision_of
    ON business_event_revision (workspace, event, seq DESC)`,
];

/** Moves business_event and business_event_revision to a single-workspace schema, keeping existing rows. */
export const SINGLE_EVENT_HOME: string[] = [
  "ALTER TABLE business_event_revision DROP CONSTRAINT IF EXISTS business_event_revision_workspace_event_fkey",
  "ALTER TABLE business_event_revision DROP CONSTRAINT IF EXISTS business_event_revision_workspace_event_revision_key",
  "DROP INDEX IF EXISTS business_event_revision_of",
  "DROP INDEX IF EXISTS business_event_slug",
  "ALTER TABLE business_event DROP CONSTRAINT IF EXISTS business_event_pkey",
  "ALTER TABLE business_event DROP COLUMN IF EXISTS workspace",
  "ALTER TABLE business_event_revision DROP COLUMN IF EXISTS workspace",
  "ALTER TABLE business_event ADD PRIMARY KEY (id)",
  "CREATE UNIQUE INDEX IF NOT EXISTS business_event_slug ON business_event (slug) WHERE NOT removed",
  "ALTER TABLE business_event_revision ADD CONSTRAINT business_event_revision_event_fkey FOREIGN KEY (event) REFERENCES business_event (id)",
  "ALTER TABLE business_event_revision ADD CONSTRAINT business_event_revision_event_revision_key UNIQUE (event, revision)",
  "CREATE INDEX IF NOT EXISTS business_event_revision_of ON business_event_revision (event, seq DESC)",
];

/** Each revision's Markdown. Null in a removal, and in revisions from before, which are in `body`. */
export const EVENT_DOCUMENTS: string[] = [
  "ALTER TABLE business_event_revision ADD COLUMN IF NOT EXISTS document text",
];

export const BRAND_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS brand_context (
    version integer PRIMARY KEY, text text NOT NULL, person text, at timestamptz NOT NULL
  )`,
];

/** Each version's Markdown. Null in versions from before, whose words are in `text`. */
export const BRAND_DOCUMENTS: string[] = [
  "ALTER TABLE brand_context ADD COLUMN IF NOT EXISTS document text",
];
