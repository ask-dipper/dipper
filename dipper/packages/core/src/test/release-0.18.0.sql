-- Dipper 0.18.0's tables, as pg_dump printed them from a database its stack.migrate made.
-- Tests upgrade it (release-database.ts). Never edit it.

CREATE SCHEMA custom_apps;

CREATE FUNCTION public.action_log_keeps() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
    END $$;

CREATE FUNCTION public.note_keeps() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
  END $$;

CREATE TABLE custom_apps.preference (
    app_id text NOT NULL,
    scope text NOT NULL,
    person text NOT NULL,
    pref_key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamp with time zone NOT NULL
);

CREATE TABLE custom_apps.record (
    app_id text NOT NULL,
    scope text NOT NULL,
    table_name text NOT NULL,
    id text NOT NULL,
    entity_key text,
    data jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    kept_at timestamp with time zone,
    kept_for text
);

CREATE TABLE public.action_log (
    seq bigint CONSTRAINT run_log_seq_not_null NOT NULL,
    run text CONSTRAINT run_log_run_not_null NOT NULL,
    task text CONSTRAINT run_log_task_not_null NOT NULL,
    person text CONSTRAINT run_log_person_not_null NOT NULL,
    origin text,
    at timestamp with time zone CONSTRAINT run_log_at_not_null NOT NULL,
    what text CONSTRAINT run_log_what_not_null NOT NULL,
    by text,
    via text CONSTRAINT run_log_via_not_null NOT NULL,
    shown text,
    seen text,
    target text,
    because text,
    outcome text,
    error text,
    part_of text,
    details jsonb,
    body text
);

CREATE TABLE public.business_event (
    id uuid NOT NULL,
    slug text NOT NULL,
    version integer NOT NULL,
    removed boolean DEFAULT false NOT NULL
);

CREATE TABLE public.business_event_revision (
    seq bigint NOT NULL,
    event uuid NOT NULL,
    revision uuid NOT NULL,
    slug text NOT NULL,
    removed boolean DEFAULT false NOT NULL,
    body jsonb,
    reporter_person uuid,
    reporter_email text NOT NULL,
    reported_at text NOT NULL,
    actor_person uuid,
    actor_email text NOT NULL,
    at timestamp with time zone NOT NULL,
    operation text,
    document text
);

CREATE SEQUENCE public.business_event_revision_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.business_event_revision_seq_seq OWNED BY public.business_event_revision.seq;

CREATE TABLE public.chat_feedback (
    person text NOT NULL,
    conversation text NOT NULL,
    answer integer NOT NULL,
    rating text NOT NULL,
    comment text,
    at timestamp with time zone NOT NULL
);

CREATE TABLE public.chat_gap (
    conversation text NOT NULL,
    call text NOT NULL,
    person text NOT NULL,
    missing text NOT NULL,
    at timestamp with time zone NOT NULL
);

CREATE TABLE public.function_approval (
    person text NOT NULL,
    function text NOT NULL,
    code text NOT NULL,
    change_limit integer NOT NULL,
    data_hours integer NOT NULL,
    at timestamp with time zone NOT NULL
);

CREATE TABLE public.home_desk (
    person text NOT NULL,
    version integer NOT NULL,
    data jsonb NOT NULL
);

CREATE TABLE public.inbox_member (
    thread text NOT NULL,
    person text NOT NULL,
    version integer NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    summary jsonb NOT NULL,
    unread boolean NOT NULL,
    done boolean NOT NULL,
    needs_answer boolean NOT NULL,
    discussion text
);

CREATE TABLE public.inbox_thread (
    id text NOT NULL,
    version integer NOT NULL,
    body jsonb NOT NULL
);

CREATE TABLE public.mcp_choice (
    person text NOT NULL,
    server text NOT NULL,
    uses jsonb NOT NULL,
    updated_at timestamp with time zone NOT NULL
);

CREATE TABLE public.mcp_vault (
    server text NOT NULL,
    owner text NOT NULL,
    kind text NOT NULL,
    sealed text NOT NULL,
    updated_at timestamp with time zone NOT NULL
);

CREATE TABLE public.news_sent (
    id text NOT NULL
);

CREATE TABLE public.note (
    workspace uuid NOT NULL,
    id uuid NOT NULL,
    version integer NOT NULL,
    corrects_id uuid,
    corrects_revision uuid,
    CONSTRAINT correction_pair CHECK ((((corrects_id IS NULL) = (corrects_revision IS NULL)) AND (corrects_id <> id)))
);

CREATE TABLE public.note_action (
    seq bigint NOT NULL,
    workspace uuid NOT NULL,
    note uuid NOT NULL,
    what text NOT NULL,
    person uuid NOT NULL,
    email text NOT NULL,
    at timestamp with time zone NOT NULL,
    revision uuid NOT NULL,
    operation text
);

CREATE SEQUENCE public.note_action_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.note_action_seq_seq OWNED BY public.note_action.seq;

CREATE TABLE public.note_erasure (
    workspace uuid NOT NULL,
    note uuid NOT NULL,
    person uuid NOT NULL,
    email text NOT NULL,
    at timestamp with time zone NOT NULL,
    operation text NOT NULL,
    audience jsonb
);

CREATE TABLE public.note_revision (
    seq bigint NOT NULL,
    workspace uuid NOT NULL,
    note uuid NOT NULL,
    id uuid NOT NULL,
    person uuid NOT NULL,
    email text NOT NULL,
    at timestamp with time zone NOT NULL,
    base uuid,
    body jsonb NOT NULL,
    evidence jsonb,
    CONSTRAINT note_revision_evidence_check CHECK (((evidence IS NULL) OR ((jsonb_typeof(evidence) = 'array'::text) AND (jsonb_array_length(evidence) <= 20))))
);

CREATE SEQUENCE public.note_revision_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.note_revision_seq_seq OWNED BY public.note_revision.seq;

CREATE TABLE public.note_subject (
    workspace uuid NOT NULL,
    note uuid NOT NULL,
    kind text NOT NULL,
    id uuid NOT NULL,
    place integer NOT NULL
);

CREATE TABLE public.note_supersession (
    workspace uuid NOT NULL,
    note uuid NOT NULL,
    revision uuid NOT NULL,
    by_note uuid NOT NULL,
    by_revision uuid NOT NULL,
    person uuid NOT NULL,
    email text NOT NULL,
    at timestamp with time zone NOT NULL,
    operation text NOT NULL,
    CONSTRAINT note_supersession_check CHECK ((by_note <> note))
);

CREATE TABLE public.note_withdrawal (
    workspace uuid NOT NULL,
    note uuid NOT NULL,
    revision uuid NOT NULL,
    person uuid NOT NULL,
    email text NOT NULL,
    at timestamp with time zone NOT NULL,
    operation text
);

CREATE TABLE public.pattern_suggestion (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    pattern_key text NOT NULL,
    kind text NOT NULL,
    dates jsonb NOT NULL,
    detected_at timestamp with time zone NOT NULL,
    dismissed_at timestamp with time zone,
    taken_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    proposal jsonb
);

CREATE TABLE public.person_fluency (
    person text NOT NULL,
    fluency text NOT NULL
);

CREATE TABLE public.personal_consent (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    memory_enabled boolean DEFAULT false NOT NULL,
    memory_decided_at timestamp with time zone,
    routine_suggestions_enabled boolean DEFAULT false NOT NULL,
    routine_suggestions_decided_at timestamp with time zone,
    suggestions_looked_at timestamp with time zone,
    messages_agreed_at timestamp with time zone
);

CREATE TABLE public.personal_preference (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    category text NOT NULL,
    value text NOT NULL,
    revision integer NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    document text
);

CREATE TABLE public.personal_preference_block (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    category text NOT NULL,
    blocked_at timestamp with time zone NOT NULL
);

CREATE TABLE public.personal_preference_revision (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    category text NOT NULL,
    revision integer NOT NULL,
    action text NOT NULL,
    previous_value text,
    value text NOT NULL,
    at timestamp with time zone NOT NULL,
    document text,
    CONSTRAINT personal_preference_revision_action_check CHECK ((action = ANY (ARRAY['added'::text, 'updated'::text])))
);

CREATE TABLE public.pulse_choice (
    person text NOT NULL,
    mode text NOT NULL,
    period text NOT NULL,
    metrics text[],
    updated_at timestamp with time zone NOT NULL
);

CREATE TABLE public.routine (
    id text NOT NULL,
    owner text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    schedule text,
    run_at timestamp with time zone,
    prompt text,
    skill text,
    skill_inputs jsonb DEFAULT '{}'::jsonb NOT NULL,
    delivery text NOT NULL,
    conversation text,
    grants jsonb DEFAULT '[]'::jsonb NOT NULL,
    state text NOT NULL,
    paused_reason text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    task jsonb,
    workspace jsonb,
    condition jsonb,
    channel text,
    standing jsonb
);

CREATE TABLE public.routine_run (
    id bigint NOT NULL,
    routine text NOT NULL,
    at timestamp with time zone NOT NULL,
    outcome text NOT NULL,
    summary text,
    error text,
    conversation text,
    cost_usd double precision,
    request_id text,
    continuation jsonb
);

ALTER TABLE public.routine_run ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.routine_run_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.routine_suggestion (
    workspace uuid NOT NULL,
    person uuid NOT NULL,
    subject_id uuid NOT NULL,
    revision text NOT NULL,
    dates jsonb NOT NULL,
    detected_at timestamp with time zone NOT NULL,
    dismissed_at timestamp with time zone
);

CREATE TABLE public.run (
    id text NOT NULL,
    task text NOT NULL,
    input jsonb NOT NULL,
    person text NOT NULL,
    asked_by text NOT NULL,
    via text NOT NULL,
    origin text,
    parent text,
    step text,
    state text NOT NULL,
    due timestamp with time zone,
    question jsonb,
    yes text,
    agreed text,
    change boolean NOT NULL,
    passed boolean NOT NULL,
    began boolean NOT NULL,
    stuck boolean NOT NULL,
    poked boolean NOT NULL,
    memo jsonb,
    result jsonb,
    error text,
    tries integer NOT NULL,
    holder text,
    lease timestamp with time zone,
    created timestamp with time zone NOT NULL,
    ended timestamp with time zone,
    seq bigint NOT NULL,
    title text,
    work jsonb,
    updated timestamp with time zone NOT NULL
);

CREATE SEQUENCE public.run_log_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.run_log_seq_seq OWNED BY public.action_log.seq;

CREATE SEQUENCE public.run_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.run_seq_seq OWNED BY public.run.seq;

CREATE TABLE public.schedule_lease (
    name text NOT NULL,
    holder text NOT NULL,
    until timestamp with time zone NOT NULL
);

CREATE TABLE public.schedule_pass (
    pass text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    succeeded_at timestamp with time zone,
    acted_at timestamp with time zone,
    error text,
    error_at timestamp with time zone
);

CREATE TABLE public.schema_version (
    one boolean DEFAULT true NOT NULL,
    version integer NOT NULL,
    CONSTRAINT schema_version_one_check CHECK (one)
);

CREATE TABLE public.usage_daily (
    day date NOT NULL,
    command text NOT NULL,
    surface text NOT NULL,
    app text DEFAULT ''::text NOT NULL,
    calls integer NOT NULL,
    failures integer NOT NULL,
    people integer NOT NULL,
    requests integer
);

CREATE TABLE public.usage_event (
    id bigint NOT NULL,
    at timestamp with time zone NOT NULL,
    command text NOT NULL,
    person text NOT NULL,
    surface text NOT NULL,
    app text,
    ms integer NOT NULL,
    ok boolean NOT NULL,
    activity jsonb
);

ALTER TABLE public.usage_event ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.usage_event_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.usage_ledger (
    id bigint NOT NULL,
    at timestamp with time zone NOT NULL,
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
    host_key boolean DEFAULT true NOT NULL
);

ALTER TABLE public.usage_ledger ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.usage_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.usage_origin (
    id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    origin jsonb NOT NULL
);

ALTER TABLE ONLY public.action_log ALTER COLUMN seq SET DEFAULT nextval('public.run_log_seq_seq'::regclass);

ALTER TABLE ONLY public.business_event_revision ALTER COLUMN seq SET DEFAULT nextval('public.business_event_revision_seq_seq'::regclass);

ALTER TABLE ONLY public.note_action ALTER COLUMN seq SET DEFAULT nextval('public.note_action_seq_seq'::regclass);

ALTER TABLE ONLY public.note_revision ALTER COLUMN seq SET DEFAULT nextval('public.note_revision_seq_seq'::regclass);

ALTER TABLE ONLY public.run ALTER COLUMN seq SET DEFAULT nextval('public.run_seq_seq'::regclass);

ALTER TABLE ONLY custom_apps.preference
    ADD CONSTRAINT preference_pkey PRIMARY KEY (app_id, scope, person, pref_key);

ALTER TABLE ONLY custom_apps.record
    ADD CONSTRAINT record_pkey PRIMARY KEY (app_id, scope, table_name, id);

ALTER TABLE ONLY public.business_event
    ADD CONSTRAINT business_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.business_event_revision
    ADD CONSTRAINT business_event_revision_event_revision_key UNIQUE (event, revision);

ALTER TABLE ONLY public.business_event_revision
    ADD CONSTRAINT business_event_revision_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY public.chat_feedback
    ADD CONSTRAINT chat_feedback_pkey PRIMARY KEY (person, conversation, answer);

ALTER TABLE ONLY public.chat_gap
    ADD CONSTRAINT chat_gap_pkey PRIMARY KEY (conversation, call);

ALTER TABLE ONLY public.function_approval
    ADD CONSTRAINT function_approval_pkey PRIMARY KEY (person, function);

ALTER TABLE ONLY public.home_desk
    ADD CONSTRAINT home_desk_pkey PRIMARY KEY (person);

ALTER TABLE ONLY public.inbox_member
    ADD CONSTRAINT inbox_member_pkey PRIMARY KEY (thread, person);

ALTER TABLE ONLY public.inbox_thread
    ADD CONSTRAINT inbox_thread_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_choice
    ADD CONSTRAINT mcp_choice_pkey PRIMARY KEY (person, server);

ALTER TABLE ONLY public.mcp_vault
    ADD CONSTRAINT mcp_vault_pkey PRIMARY KEY (server, owner, kind);

ALTER TABLE ONLY public.news_sent
    ADD CONSTRAINT news_sent_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.note_action
    ADD CONSTRAINT note_action_pkey PRIMARY KEY (seq);

ALTER TABLE public.note_action
    ADD CONSTRAINT note_action_requires_operation CHECK ((operation IS NOT NULL)) NOT VALID;

ALTER TABLE ONLY public.note_erasure
    ADD CONSTRAINT note_erasure_pkey PRIMARY KEY (workspace, note);

ALTER TABLE ONLY public.note_erasure
    ADD CONSTRAINT note_erasure_workspace_operation_key UNIQUE (workspace, operation);

ALTER TABLE ONLY public.note
    ADD CONSTRAINT note_pkey PRIMARY KEY (workspace, id);

ALTER TABLE ONLY public.note_revision
    ADD CONSTRAINT note_revision_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY public.note_revision
    ADD CONSTRAINT note_revision_workspace_note_id_key UNIQUE (workspace, note, id);

ALTER TABLE ONLY public.note_subject
    ADD CONSTRAINT note_subject_pkey PRIMARY KEY (workspace, note, kind, id);

ALTER TABLE ONLY public.note_supersession
    ADD CONSTRAINT note_supersession_pkey PRIMARY KEY (workspace, note);

ALTER TABLE ONLY public.note_supersession
    ADD CONSTRAINT note_supersession_workspace_operation_key UNIQUE (workspace, operation);

ALTER TABLE ONLY public.note_withdrawal
    ADD CONSTRAINT note_withdrawal_pkey PRIMARY KEY (workspace, note);

ALTER TABLE ONLY public.pattern_suggestion
    ADD CONSTRAINT pattern_suggestion_pkey PRIMARY KEY (workspace, person, pattern_key);

ALTER TABLE ONLY public.person_fluency
    ADD CONSTRAINT person_fluency_pkey PRIMARY KEY (person);

ALTER TABLE ONLY public.personal_consent
    ADD CONSTRAINT personal_consent_pkey PRIMARY KEY (workspace, person);

ALTER TABLE ONLY public.personal_preference_block
    ADD CONSTRAINT personal_preference_block_pkey PRIMARY KEY (workspace, person, category);

ALTER TABLE ONLY public.personal_preference
    ADD CONSTRAINT personal_preference_pkey PRIMARY KEY (workspace, person, category);

ALTER TABLE ONLY public.personal_preference_revision
    ADD CONSTRAINT personal_preference_revision_pkey PRIMARY KEY (workspace, person, category, revision);

ALTER TABLE ONLY public.pulse_choice
    ADD CONSTRAINT pulse_choice_pkey PRIMARY KEY (person);

ALTER TABLE ONLY public.routine
    ADD CONSTRAINT routine_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.routine_run
    ADD CONSTRAINT routine_run_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.routine_suggestion
    ADD CONSTRAINT routine_suggestion_pkey PRIMARY KEY (workspace, person, subject_id);

ALTER TABLE ONLY public.action_log
    ADD CONSTRAINT run_log_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY public.run
    ADD CONSTRAINT run_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.schedule_lease
    ADD CONSTRAINT schedule_lease_pkey PRIMARY KEY (name);

ALTER TABLE ONLY public.schedule_pass
    ADD CONSTRAINT schedule_pass_pkey PRIMARY KEY (pass);

ALTER TABLE ONLY public.schema_version
    ADD CONSTRAINT schema_version_pkey PRIMARY KEY (one);

ALTER TABLE ONLY public.usage_daily
    ADD CONSTRAINT usage_daily_pkey PRIMARY KEY (day, command, surface, app);

ALTER TABLE ONLY public.usage_event
    ADD CONSTRAINT usage_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.usage_ledger
    ADD CONSTRAINT usage_ledger_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.usage_origin
    ADD CONSTRAINT usage_origin_pkey PRIMARY KEY (id);

CREATE INDEX custom_app_record_entity ON custom_apps.record USING btree (app_id, scope, table_name, entity_key) WHERE (entity_key IS NOT NULL);

CREATE INDEX custom_app_record_kept ON custom_apps.record USING btree (kept_at) WHERE (scope = 'kept'::text);

CREATE INDEX custom_app_record_lookup ON custom_apps.record USING btree (app_id, scope, table_name, updated_at DESC, id DESC);

CREATE UNIQUE INDEX action_log_once ON public.action_log USING btree (run, ((what = 'began'::text))) WHERE ("left"(run, 2) <> 'r_'::text);

CREATE INDEX action_log_origin ON public.action_log USING btree (origin) WHERE (origin IS NOT NULL);

CREATE INDEX action_log_run ON public.action_log USING btree (run, seq);

CREATE INDEX business_event_end ON public.business_event_revision USING btree (COALESCE((body #>> '{dates,end}'::text[]), (body #>> '{dates,start}'::text[]), '9999-12-31'::text) COLLATE "C");

CREATE INDEX business_event_revision_of ON public.business_event_revision USING btree (event, seq DESC);

CREATE UNIQUE INDEX business_event_slug ON public.business_event USING btree (slug) WHERE (NOT removed);

CREATE INDEX business_event_start ON public.business_event_revision USING btree (COALESCE((body #>> '{dates,start}'::text[]), ''::text) COLLATE "C");

CREATE INDEX business_event_time ON public.business_event_revision USING btree (at);

CREATE INDEX inbox_person ON public.inbox_member USING btree (person, updated_at DESC);

CREATE INDEX note_action_of ON public.note_action USING btree (workspace, note, seq);

CREATE UNIQUE INDEX note_action_operation ON public.note_action USING btree (workspace, operation);

CREATE INDEX note_corrections ON public.note USING btree (workspace, corrects_id, corrects_revision) WHERE (corrects_id IS NOT NULL);

CREATE INDEX note_publication_time ON public.note_action USING btree (workspace, at);

CREATE INDEX note_revision_from ON public.note_revision USING btree (workspace, COALESCE((body #>> '{effective,from}'::text[]), ''::text) COLLATE "C");

CREATE INDEX note_revision_time ON public.note_revision USING btree (workspace, at);

CREATE INDEX note_revision_to ON public.note_revision USING btree (workspace, COALESCE((body #>> '{effective,to}'::text[]), '9999-12-31'::text) COLLATE "C");

CREATE INDEX note_subject_of ON public.note_subject USING btree (workspace, kind, id);

CREATE INDEX note_supersession_by ON public.note_supersession USING btree (workspace, by_note);

CREATE UNIQUE INDEX note_withdrawal_operation ON public.note_withdrawal USING btree (workspace, operation) WHERE (operation IS NOT NULL);

CREATE INDEX pattern_suggestion_detected ON public.pattern_suggestion USING btree (detected_at);

CREATE INDEX personal_preference_time ON public.personal_preference_revision USING btree (workspace, person, at);

CREATE INDEX routine_conversation ON public.routine USING btree (conversation) WHERE (conversation IS NOT NULL);

CREATE INDEX routine_owner ON public.routine USING btree (owner);

CREATE UNIQUE INDEX routine_run_request ON public.routine_run USING btree (routine, request_id);

CREATE INDEX routine_run_routine ON public.routine_run USING btree (routine, at);

CREATE INDEX routine_run_waiting ON public.routine_run USING btree (conversation) WHERE (outcome = 'waiting'::text);

CREATE INDEX routine_suggestion_detected ON public.routine_suggestion USING btree (detected_at);

CREATE INDEX run_due ON public.run USING btree (due, seq) WHERE (state = ANY (ARRAY['ready'::text, 'waiting'::text]));

CREATE INDEX run_ended ON public.run USING btree (ended) WHERE (ended IS NOT NULL);

CREATE INDEX run_lease ON public.run USING btree (lease) WHERE (state = 'running'::text);

CREATE INDEX run_needs ON public.run USING btree (seq) WHERE (stuck OR (state = 'unknown'::text));

CREATE INDEX run_origin ON public.run USING btree (origin) WHERE (origin IS NOT NULL);

CREATE INDEX run_parent ON public.run USING btree (parent, seq) WHERE (parent IS NOT NULL);

CREATE INDEX run_person_updated ON public.run USING btree (person, updated DESC, seq DESC) WHERE (parent IS NULL);

CREATE INDEX usage_event_at ON public.usage_event USING btree (at);

CREATE INDEX usage_event_opens ON public.usage_event USING btree (person, at) WHERE ((command = 'app.get'::text) AND ok);

CREATE INDEX usage_ledger_conversation ON public.usage_ledger USING btree (conversation);

CREATE INDEX usage_ledger_month ON public.usage_ledger USING btree (month);

CREATE INDEX usage_origin_at ON public.usage_origin USING btree (at);

CREATE TRIGGER action_log_keeps BEFORE DELETE OR UPDATE ON public.action_log FOR EACH ROW EXECUTE FUNCTION public.action_log_keeps();

CREATE TRIGGER note_action_keeps BEFORE DELETE OR UPDATE ON public.note_action FOR EACH ROW EXECUTE FUNCTION public.note_keeps();

CREATE TRIGGER note_erasure_keeps BEFORE DELETE OR UPDATE ON public.note_erasure FOR EACH ROW EXECUTE FUNCTION public.note_keeps();

CREATE TRIGGER note_keeps BEFORE DELETE OR UPDATE ON public.note FOR EACH ROW EXECUTE FUNCTION public.note_keeps();

CREATE TRIGGER note_revision_keeps BEFORE DELETE OR UPDATE ON public.note_revision FOR EACH ROW EXECUTE FUNCTION public.note_keeps();

CREATE TRIGGER note_subject_keeps BEFORE DELETE OR UPDATE ON public.note_subject FOR EACH ROW EXECUTE FUNCTION public.note_keeps();

CREATE TRIGGER note_supersession_keeps BEFORE DELETE OR UPDATE ON public.note_supersession FOR EACH ROW EXECUTE FUNCTION public.note_keeps();

CREATE TRIGGER note_withdrawal_keeps BEFORE DELETE OR UPDATE ON public.note_withdrawal FOR EACH ROW EXECUTE FUNCTION public.note_keeps();

ALTER TABLE ONLY public.business_event_revision
    ADD CONSTRAINT business_event_revision_event_fkey FOREIGN KEY (event) REFERENCES public.business_event(id);

ALTER TABLE ONLY public.note
    ADD CONSTRAINT correction_target FOREIGN KEY (workspace, corrects_id, corrects_revision) REFERENCES public.note_revision(workspace, note, id);

ALTER TABLE ONLY public.inbox_member
    ADD CONSTRAINT inbox_member_thread_fkey FOREIGN KEY (thread) REFERENCES public.inbox_thread(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.note_action
    ADD CONSTRAINT note_action_workspace_note_fkey FOREIGN KEY (workspace, note) REFERENCES public.note(workspace, id);

ALTER TABLE ONLY public.note_action
    ADD CONSTRAINT note_action_workspace_note_revision_fkey FOREIGN KEY (workspace, note, revision) REFERENCES public.note_revision(workspace, note, id);

ALTER TABLE ONLY public.note_erasure
    ADD CONSTRAINT note_erasure_workspace_note_fkey FOREIGN KEY (workspace, note) REFERENCES public.note(workspace, id);

ALTER TABLE ONLY public.note_revision
    ADD CONSTRAINT note_revision_workspace_note_base_fkey FOREIGN KEY (workspace, note, base) REFERENCES public.note_revision(workspace, note, id);

ALTER TABLE ONLY public.note_revision
    ADD CONSTRAINT note_revision_workspace_note_fkey FOREIGN KEY (workspace, note) REFERENCES public.note(workspace, id);

ALTER TABLE ONLY public.note_subject
    ADD CONSTRAINT note_subject_workspace_note_fkey FOREIGN KEY (workspace, note) REFERENCES public.note(workspace, id);

ALTER TABLE ONLY public.note_supersession
    ADD CONSTRAINT note_supersession_workspace_by_note_by_revision_fkey FOREIGN KEY (workspace, by_note, by_revision) REFERENCES public.note_revision(workspace, note, id);

ALTER TABLE ONLY public.note_supersession
    ADD CONSTRAINT note_supersession_workspace_note_revision_fkey FOREIGN KEY (workspace, note, revision) REFERENCES public.note_revision(workspace, note, id);

ALTER TABLE ONLY public.note_withdrawal
    ADD CONSTRAINT note_withdrawal_workspace_note_revision_fkey FOREIGN KEY (workspace, note, revision) REFERENCES public.note_revision(workspace, note, id);

ALTER TABLE ONLY public.routine_run
    ADD CONSTRAINT routine_run_routine_fkey FOREIGN KEY (routine) REFERENCES public.routine(id) ON DELETE CASCADE;
