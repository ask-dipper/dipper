// Workspace commands for Data, Data health, Routines, Metrics, Drafts, Settings, and Tokens.
// api.ts passes its own `run` here so fetch stays in api.ts alone.
import {
  AccessEdited,
  AccessList,
  AudiencePreviewResult,
  CubeEditPreviewResult,
  CalendarApplied,
  CalendarPreview,
  type CalendarRequest,
  ConnectionInfo,
  type Fluency,
  FluencyChoice,
  NamedPerson,
  Whoami,
  RevokedAccess,
  SessionInfo,
  type CheckQuery,
  CheckStart,
  Finding,
  CleanedTables,
  CubeDetails,
  CubeList,
  CubeOrganization,
  type CubeOrganizationEdit,
  DbtModelName,
  DbtModelPreview,
  DEFAULT_CUBE_ICON,
  DraftSummary,
  GroupMembers,
  HistoryCanceled,
  type HistoryLoad,
  HistoryStarted,
  KeptDimensionDraft,
  KeptModelDraft,
  KeptPipeDraft,
  type KeyForm,
  KeySet,
  LineageBuilds,
  LineageGraph,
  RefreshApplied,
  RefreshChoices,
  RefreshPreview,
  type RefreshRule,
  RefreshStandings,
  ListedDraft,
  LoadHistory,
  LoadList,
  LoadStarted,
  LONGEST_TEXT,
  McpChanged,
  type McpPage,
  McpServerList,
  McpSignedIn,
  type McpSignIn,
  McpProvider,
  McpSignInStarted,
  McpToolList,
  type McpChoiceChange,
  MetricPreviewResult,
  MetricWording,
  ModelCleanup,
  ModelDetail,
  ModelRows,
  ModelSql,
  ModelSummary,
  NewToken,
  type OneLoad,
  OneRun,
  PersonInfo,
  PipeCheckNow,
  QueryResult,
  type PlainSchedule,
  PublishedVersion,
  type Preset,
  type QueryInput,
  RawTables,
  type RawTable,
  RemovedRoutine,
  RevokedToken,
  RoutineRun,
  RoutineRunStarted,
  RoutineView,
  type RoutineTransferInput,
  RunCanceled,
  RunHistory,
  RunLog,
  ScopeMembers,
  ReviewPreviewResult,
  SegmentPreviewResult,
  SwitchedLoad,
  type TokenDays,
  TokenInfo,
  EmptyPreview,
  EmptyStatus,
  type EmptiedTable,
  TrimPreview,
  TrimStatus,
  SettingsChanged,
} from "@dipper/core/browser";
import Type, { type Static, type TSchema } from "typebox";
import { ApiError, parsed } from "./response.ts";

/** Runs a command and returns its result, checked against the schema. */
export type Run = <T extends TSchema>(
  name: string,
  input: object,
  schema: T,
  signal?: AbortSignal,
) => Promise<Static<T>>;

type RoutineCheck = NonNullable<RoutineView["check"]>;

/** What "Alert me" on a component makes: a routine that only checks one of its numbers. */
interface NewAlert {
  readonly name: string;
  readonly schedule: PlainSchedule;
  readonly check: {
    readonly query: CheckQuery;
    readonly preset: Preset;
    readonly channel?: RoutineCheck["channel"];
    readonly note?: string;
    readonly app?: string;
  };
}

/** What the page reads of a restore: what the draft holds that the earlier version didn't. */
const RestoredMetric = Type.Object({ notes: Type.Array(Type.String()) });
type RestoredMetric = Static<typeof RestoredMetric>;

/** A draft at the version the page showed: its kind, such as metric, and the name it is kept by. */
export interface SeenDraft {
  readonly kind: string;
  readonly name: string;
  readonly version: number;
}

/** A draft to publish. A pipe's names the columns of each table its check loaded that hold personal data. */
export interface PublishedDraft extends SeenDraft {
  readonly pii?: Readonly<Record<string, readonly string[]>>;
}

/** The days a history load asks for, as YYYY-MM-DD, and whether to load loaded days again. */
interface HistoryAsk {
  readonly load: string;
  readonly from: string;
  readonly to: string;
  readonly reload: boolean;
}

interface TrimAsk {
  readonly load: string;
  readonly cutoff: string;
}

interface ConfirmTrim extends TrimAsk {
  readonly preview: string;
  readonly projectCheck: string;
}

export type Role = PersonInfo["role"];

/** A group or a scope, by its name in access.yaml. */
export interface Named {
  readonly kind: "group" | "scope";
  readonly name: string;
}

/** People in a group, or people who hold a scope directly and groups that carry it. */
export interface Holding extends Named {
  readonly people?: readonly string[];
  /** For a scope only: the groups that carry it. */
  readonly groups?: readonly string[];
}

/**
 * A reply whose fields the page doesn't use. Each kind of draft answers a publish and a discard its
 * own way, and by then the write is done, so no reply may read as a failure.
 */
const NOTHING_READ = Type.Unknown();

/** How many rows the Models and Raw tables layers read: the most their commands give. */
const ROWS_SHOWN = 50;

function dataCommands(run: Run) {
  return {
    /** Every cube the person's groups can query, with its columns. */
    listCubes: async (): Promise<CubeList> => run("cube.list", {}, CubeList),
    organizeCubes: async (input: CubeOrganizationEdit): Promise<CubeOrganization> =>
      run("cube.organize", input, CubeOrganization),
    /** Sets a cube's icon in the Cube model, by its Lucide name, and gives the icon it has now. */
    setCubeIcon: async (cube: string, icon: string): Promise<string> =>
      (await run("cube.change", { cube, icon }, CubeDetails)).icon ?? DEFAULT_CUBE_ICON,
    /** A query's rows, as the person's groups may see them. */
    runQuery: async (query: QueryInput, signal?: AbortSignal): Promise<QueryResult> =>
      run("query.run", query, QueryResult, signal),
    /** A segment's draft: the rows it keeps against every row. */
    previewSegmentDraft: async (name: string): Promise<SegmentPreviewResult> =>
      run("draft.preview", { kind: "segment", name }, SegmentPreviewResult),
    /** A dimension's draft as it was drafted. A dimension has no preview. */
    getDimensionDraft: async (name: string): Promise<KeptDimensionDraft> =>
      run("draft.get", { kind: "dimension", name }, KeptDimensionDraft),
    /** The draft of who sees a cube: who sees each member now and after, and what stops showing. */
    previewCubeAccessDraft: async (cube: string): Promise<AudiencePreviewResult> =>
      run("draft.preview", { kind: "cube.access", name: cube }, AudiencePreviewResult),
    /** The review of a cube's columns: what it records of each, and what Cube counted in it. */
    previewCubeReviewDraft: async (cube: string): Promise<ReviewPreviewResult> =>
      run("draft.preview", { kind: "cube.review", name: cube }, ReviewPreviewResult),
    /** The draft of a cube's file: what it changes, who sees less, and what uses it. */
    previewCubeEditDraft: async (cube: string): Promise<CubeEditPreviewResult> =>
      run("draft.preview", { kind: "cube.edit", name: cube }, CubeEditPreviewResult),
  };
}

function metricAndDraftCommands(run: Run) {
  return {
    /** Saves a metric's title, description, aliases, icon, and whether it is unlisted, for a developer. */
    setMetricWording: async (
      wording: Omit<MetricWording, "file" | "warnings">,
    ): Promise<MetricWording> => run("metric.set_wording", wording, MetricWording),
    /** Each published version of a metric, newest first. */
    metricHistory: async (metric: string): Promise<PublishedVersion[]> =>
      run("metric.history", { metric }, Type.Array(PublishedVersion)),
    /**
     * Puts an earlier version into the metric's draft. `replacing` is the version of the draft the
     * person agreed to discard first. A draft that changed since is refused.
     */
    restoreMetricVersion: async (
      metric: string,
      commit: string,
      replacing?: number,
    ): Promise<RestoredMetric> => {
      const over = replacing === undefined ? {} : { replace: true, version: replacing };
      return run("metric.restore_version", { metric, commit, ...over }, RestoredMetric);
    },
    /** A metric's draft run in Cube beside the nearest metrics, for the people who may publish it. */
    previewMetricDraft: async (name: string): Promise<MetricPreviewResult> =>
      run("draft.preview", { kind: "metric", name }, MetricPreviewResult),
    /** The drafts of one kind nobody has published yet, for the people who may publish them. */
    listKeptDrafts: async (kind: string): Promise<ListedDraft[]> =>
      run("draft.list", { kind }, Type.Array(ListedDraft)),
    /** What publishing the draft would do, in Dipper's own words, null when there is nothing to say. */
    keptDraftSummary: async (draft: SeenDraft): Promise<DraftSummary> =>
      run("draft.summary", draft, DraftSummary),
    publishKeptDraft: async (draft: PublishedDraft): Promise<void> => {
      await run("draft.publish", draft, NOTHING_READ);
    },
    discardKeptDraft: async (draft: SeenDraft): Promise<void> => {
      await run("draft.discard", draft, NOTHING_READ);
    },
  };
}

function modelAndRawCommands(run: Run) {
  return {
    cleanupModel: async (model: string): Promise<ModelCleanup> =>
      run("dbt.cleanup", { model }, ModelCleanup),
    listModelCleanup: async (): Promise<string[]> =>
      run("dbt.cleanup.list", {}, Type.Array(DbtModelName)),
    /** Every model in the client's dbt project, with what feeds it. */
    listModels: async (): Promise<ModelSummary[]> => run("mart.list", {}, Type.Array(ModelSummary)),
    /** End-to-end lineage across raw loads, staging, dbt models, cubes, apps, and alerts. */
    getLineage: async (): Promise<LineageGraph> => run("lineage.get", {}, LineageGraph),
    /** Which models the dbt project's runs built since an instant, for how long, and why. */
    getLineageBuilds: async (since: string): Promise<LineageBuilds> =>
      run("lineage.builds", { since, limit: 3000 }, LineageBuilds),
    /** What makes a model due for a build, and the loads a rule could follow. For developers. */
    getRefreshRule: async (model: string): Promise<RefreshChoices> =>
      run("lineage.refresh.get", { model }, RefreshChoices),
    /** What another rule would change. It changes nothing. */
    previewRefreshRule: async (model: string, rule: RefreshRule): Promise<RefreshPreview> =>
      run("lineage.refresh.preview", { model, rule }, RefreshPreview),
    /** Saves the rule a preview showed, at that preview's version. */
    applyRefreshRule: async (
      model: string,
      rule: RefreshRule,
      version: string,
    ): Promise<RefreshApplied> =>
      run("lineage.refresh.apply", { model, rule, version }, RefreshApplied),
    /** Where each model with a rule stands. For developers. */
    listRefreshRules: async (): Promise<RefreshStandings> =>
      run("lineage.refresh.list", {}, RefreshStandings),
    /** One of the client's models, with its columns. */
    getModel: async (model: string): Promise<ModelDetail> =>
      run("mart.get", { name: model }, ModelDetail),
    /** The tables Dipper Connectors cleans for every source, by name, or for one source with their columns. */
    listCleanedTables: async (source?: string): Promise<CleanedTables> =>
      run("source.tables", source === undefined ? {} : { source }, CleanedTables),
    /** A model's first rows as the warehouse has them, with each column's type there. */
    getModelRows: async (model: string): Promise<ModelRows> =>
      run("mart.rows", { mart: model, rows: ROWS_SHOWN, characters: LONGEST_TEXT }, ModelRows),
    /** The model’s SQL as written in the dbt project, or null if it has no SQL file. */
    getModelSql: async (model: string): Promise<ModelSql> =>
      run("mart.sql", { name: model }, ModelSql),
    /** A model's draft as it would write the model, for developers. */
    getModelDraft: async (model: string): Promise<KeptModelDraft> =>
      run("draft.get", { kind: "dbt", name: model }, KeptModelDraft),
    /** A model's draft's files as they would change, its latest check, and what reads the model. */
    previewModelDraft: async (model: string): Promise<DbtModelPreview> =>
      run("draft.preview", { kind: "dbt", name: model }, DbtModelPreview),
    /** A load's raw tables with their columns, or one table with its first rows. */
    lookAtRaw: async (load: string, table?: string): Promise<RawTable[]> => {
      const asked =
        table === undefined
          ? { load }
          : { load, table, rows: ROWS_SHOWN, characters: LONGEST_TEXT };
      return (await run("source.raw.look", asked, RawTables)).tables;
    },
  };
}

function trimHistoryCommands(run: Run) {
  return {
    preview: async (ask: TrimAsk): Promise<TrimPreview> =>
      run("load.history.trim.preview", ask, TrimPreview),
    apply: async (ask: ConfirmTrim): Promise<Static<typeof LoadStarted>> =>
      run("load.history.trim.apply", ask, LoadStarted),
    status: async (id: string): Promise<TrimStatus> =>
      run("load.history.trim.status", { run: id }, TrimStatus),
    check: async (id: string): Promise<OneRun> => run("run.get", { run: id }, OneRun),
    rebuild: async (id: string, retry: boolean): Promise<Static<typeof LoadStarted>> =>
      run("load.history.trim.rebuild", { run: id, retry }, LoadStarted),
  };
}

function emptyTableCommands(run: Run) {
  return {
    preview: async (at: EmptiedTable): Promise<EmptyPreview> =>
      run("source.table.empty.preview", at, EmptyPreview),
    apply: async (
      ask: EmptiedTable & { readonly preview: string; readonly rows: number },
    ): Promise<EmptyPreview> => run("source.table.empty.apply", ask, EmptyPreview),
    status: async (id: string): Promise<EmptyStatus> =>
      run("source.table.empty.status", { run: id }, EmptyStatus),
  };
}

function scheduleCommands(run: Run) {
  return {
    addSchedule: async ({
      cadence,
      ...place
    }: {
      source: string;
      connection?: string;
      cadence: string;
    }) =>
      run(
        "source.set",
        { ...place, settings: { schedule: { refresh: cadence } } },
        SettingsChanged,
      ),
    previewSchedules: async (input: CalendarRequest) =>
      run("load.schedule.preview", input, CalendarPreview),
    applySchedules: async (input: CalendarRequest, version: string) =>
      run("load.schedule.apply", { ...input, version }, CalendarApplied),
    /** Switches one of a load's schedules on or off, and answers with the load as it now is. */
    switchSchedule: async (load: string, schedule: string, on: boolean): Promise<OneLoad> =>
      (await run("load.schedule", { load, schedule, on }, SwitchedLoad)).load,
  };
}

function healthCommands(run: Run) {
  return {
    /** The loads Dagster offers, each with its last and next run, for the Data health page. */
    listLoads: async (signal?: AbortSignal): Promise<LoadList> =>
      run("load.list", {}, LoadList, signal),
    ...scheduleCommands(run),
    /** Checks the prepared project in scratch schemas, without publishing it. */
    checkProject: async (commit: string): Promise<void> => {
      await run("dbt.project.check", { commit }, LoadStarted);
    },
    /** Makes the exact project commit live after reviewing its passing check. */
    publishProject: async (commit: string, check: string) =>
      run(
        "dbt.project.publish",
        { commit, check },
        Type.Object({ buildProblem: Type.Optional(Type.String()) }),
      ),
    /** Starts one run of a load, for developers. */
    startLoad: async (load: string, schedule?: string): Promise<void> => {
      await run("load.start", { load, schedule }, LoadStarted);
    },
    /** A load's days, which of them are loaded, and its newest history loads. */
    loadHistory: async (load: string, signal?: AbortSignal): Promise<LoadHistory> =>
      run("load.history", { load }, LoadHistory, signal),
    /** Extends which past days a load covers. */
    extendHistory: async (load: string, from: string): Promise<void> => {
      await run("load.history.extend", { load, from }, LoadHistory);
    },
    startHistory: async (start: HistoryAsk): Promise<HistoryStarted> =>
      run("load.history.start", start, HistoryStarted),
    /** Stops a history load, and answers with it as it then stands. */
    cancelHistory: async (id: string): Promise<HistoryLoad> =>
      (await run("load.history.cancel", { id }, HistoryCanceled)).historyLoad,
    trimHistory: trimHistoryCommands(run),
    emptyTable: emptyTableCommands(run),
    /** Every run asked for since an instant, of any job, newest first, for the run timeline. */
    runHistory: async (since: string, signal?: AbortSignal): Promise<RunHistory> =>
      run("run.history", { since }, RunHistory, signal),
    /** One run, with Dagster's reason when it failed and how long its job usually takes. */
    getRun: async (id: string): Promise<OneRun> => run("run.get", { run: id }, OneRun),
    /** The end of a run's log, for developers. */
    runLog: async (id: string): Promise<RunLog> => run("run.logs", { run: id, lines: 200 }, RunLog),
    /** Cancels a queued or running run, and answers with the run as it then stands. */
    cancelRun: async (id: string): Promise<OneRun> =>
      (await run("run.cancel", { run: id }, RunCanceled)).run,
    /** Writes a source's key from its form in the chat, straight to Dipper Connectors' settings folder. */
    setSourceKey: async (
      source: string,
      values: Readonly<Record<string, string>>,
      confirmed: Pick<KeyForm, "file" | "hosts">,
      connection?: string,
    ): Promise<KeySet> => run("source.key.set", { source, values, confirmed, connection }, KeySet),
    /** A pipe's draft: what it loads, the hosts it reaches, and whether it runs its own Python. */
    getPipeDraft: async (pipe: string): Promise<KeptPipeDraft> =>
      run("draft.get", { kind: "source.pipe", name: pipe }, KeptPipeDraft),
    /** The draft's version now and its latest check, with what each table loaded. */
    getPipeCheck: async (pipe: string): Promise<PipeCheckNow> =>
      run("draft.check.get", { kind: "source.pipe", name: pipe }, PipeCheckNow),
  };
}

const OPS = {
  group: { on: "group.add_people", off: "group.remove_people", made: GroupMembers },
  scope: { on: "scope.give", off: "scope.take", made: ScopeMembers },
} as const;

/** An op's input: the group or scope by its kind, and the holders named, leaving out none. */
function holders({ kind, name, people = [], groups = [] }: Holding): object {
  return {
    [kind]: name,
    ...(people.length === 0 ? {} : { people }),
    ...(groups.length === 0 ? {} : { groups }),
  };
}

function peopleCommands(run: Run) {
  /** access.edit with the one op, answering with its result, as the op's own schema reads it. */
  const edit = async <T extends TSchema>(
    op: string,
    input: object,
    made: T,
  ): Promise<Static<T>> => {
    const { results } = await run("access.edit", { ops: [{ op, ...input }] }, AccessEdited);
    const [result] = results;
    return parsed(made, result);
  };
  return {
    /** Everyone who can sign in, every group, and every scope. */
    listAccess: async (): Promise<AccessList> => run("access.list", {}, AccessList),
    addPerson: async (email: string, role: Role): Promise<PersonInfo> =>
      edit("person.add", { email, role }, PersonInfo),
    changePerson: async (
      email: string,
      change: { readonly role?: Role; readonly admin?: boolean },
    ): Promise<PersonInfo> => edit("person.change", { email, ...change }, PersonInfo),
    /** Changes the listed roles in one access.edit transaction. */
    changePeopleRole: async (people: readonly string[], role: Role): Promise<void> => {
      const ops = people.map((email) => ({ op: "person.change", email, role }));
      await run("access.edit", { ops }, AccessEdited);
    },
    /** Throws after the removal too, when it left something undone that the admin should know. */
    removePerson: async (email: string): Promise<void> => {
      const ops = [{ op: "person.remove", email }];
      const { sharedChats } = await run("access.edit", { ops }, AccessEdited);
      if (sharedChats !== undefined) {
        throw new ApiError(`${email} was removed. ${sharedChats}`);
      }
    },
    /** Emails a listed person that they can sign in. At most one an hour goes to each. */
    invitePerson: async (email: string): Promise<unknown> =>
      run("access.person.invite", { email }, Type.Unknown()),
    /** Puts the people in the group or gives the scope when `on`, and takes it back when not. */
    setHolding: async (holding: Holding, on: boolean): Promise<unknown> => {
      const { made, ...names } = OPS[holding.kind];
      return edit(on ? names.on : names.off, holders(holding), made);
    },
    /** Adds a new group or scope, with what it is for, and its first holders if it has any. */
    createHolding: async (holding: Holding, description: string): Promise<unknown> =>
      edit(`${holding.kind}.create`, { ...holders(holding), description }, OPS[holding.kind].made),
    /** Changes what a group is for, or what a scope lets people see. */
    describeNamed: async ({ kind, name }: Named, description: string): Promise<unknown> =>
      edit(`${kind}.describe`, { [kind]: name, description }, OPS[kind].made),
    /** Renames a group or a scope in every file that names it, in one commit. */
    renameNamed: async ({ kind, name }: Named, to: string): Promise<unknown> =>
      edit(`${kind}.rename`, { [kind]: name, to }, Type.Unknown()),
    /** Takes a group or a scope out of every file that names it, or says which to change first. */
    removeNamed: async ({ kind, name }: Named): Promise<unknown> =>
      edit(`${kind}.remove`, { [kind]: name }, Type.Unknown()),
  };
}

function tokenCommands(run: Run) {
  return {
    /** The person's API tokens, or everyone's for an admin. */
    listTokens: async (everyone: boolean): Promise<TokenInfo[]> =>
      run("token.list", { everyone }, Type.Array(TokenInfo)),
    /** Makes a token that lasts this many days. The result holds the token, shown only once. */
    createToken: async (name: string, days: TokenDays): Promise<NewToken> =>
      run("token.create", { name, days }, NewToken),
    revokeToken: async (id: string): Promise<void> => {
      await run("token.revoke", { id }, RevokedToken);
    },
  };
}

/** Connected apps and sign-ins: the person's own, or everyone's for an admin. */
function accountCommands(run: Run) {
  return {
    listConnectedApps: async (everyone: boolean): Promise<ConnectionInfo[]> =>
      run("connected_app.list", { everyone }, Type.Array(ConnectionInfo)),
    revokeConnectedApp: async (id: string): Promise<void> => {
      await run("connected_app.revoke", { id }, RevokedAccess);
    },
    listSessions: async (everyone: boolean): Promise<SessionInfo[]> =>
      run("session.list", { everyone }, Type.Array(SessionInfo)),
    revokeSession: async (id: string): Promise<void> => {
      await run("session.revoke", { id }, RevokedAccess);
    },
    /** Changes the person's own name. */
    updateName: async (name: string): Promise<void> => {
      await run("person.name.set", { name }, NamedPerson);
    },
    /** Who the person is, with the groups and scopes they hold. */
    whoami: async (): Promise<Whoami> => run("whoami", {}, Whoami),
    /** How technical Dipper's words are with the person in chat. */
    fluency: async (): Promise<Fluency> => (await run("whoami", {}, Whoami)).fluency,
    setFluency: async (fluency: Fluency): Promise<void> => {
      await run("person.fluency.set", { fluency }, FluencyChoice);
    },
  };
}

function routineCommands(run: Run) {
  return {
    /** The query a check on one of an app's datasets starts from, with the page's input values. */
    checkFromDataset: async (
      app: string,
      dataset: string,
      inputs: Readonly<Record<string, unknown>>,
    ): Promise<CheckStart> => run("routine.from_dataset", { app, dataset, inputs }, CheckStart),
    /** What the check would find now. Nothing is saved or sent. */
    previewCheck: async (query: CheckQuery, preset: Preset): Promise<Finding> =>
      run("routine.preview", { query, preset }, Finding),
    createAlert: async (alert: NewAlert): Promise<RoutineView> =>
      run("routine.create", alert, RoutineView),
    /** The signed-in person's routines, alerts among them. */
    listRoutines: async (): Promise<RoutineView[]> =>
      run("routine.list", {}, Type.Array(RoutineView)),
    /** Everyone's, for an admin, without what each does. */
    listAllRoutines: async (): Promise<RoutineView[]> =>
      run("routine.list", { everyone: true }, Type.Array(RoutineView)),
    getRoutine: async (id: string): Promise<RoutineView> => run("routine.get", { id }, RoutineView),
    /** A routine's runs, newest first, for its owner. */
    routineRuns: async (id: string): Promise<RoutineRun[]> =>
      run("routine.runs", { id }, Type.Array(RoutineRun)),
    changeDelivery: async (id: string, channel: RoutineCheck["channel"]) =>
      run("routine.update", { id, channel }, RoutineView),
    pauseRoutine: async (id: string): Promise<RoutineView> =>
      run("routine.pause", { id }, RoutineView),
    resumeRoutine: async (id: string): Promise<RoutineView> =>
      run("routine.resume", { id }, RoutineView),
    runRoutine: async (id: string): Promise<RoutineRunStarted> =>
      run("routine.run", { id }, RoutineRunStarted),
    removeRoutine: async (id: string): Promise<void> => {
      await run("routine.remove", { id }, RemovedRoutine);
    },
    revokeRoutineGrant: async (id: string, grantId: string): Promise<RoutineView> =>
      run("routine.grant.revoke", { id, grantId }, RoutineView),
    /** Hands the person's routine to the workspace, or changes what one it has may see and do. */
    transferRoutine: async (transfer: RoutineTransferInput): Promise<RoutineView> =>
      run("routine.transfer", transfer, RoutineView),
    takeRoutine: async (id: string): Promise<RoutineView> =>
      run("routine.take", { id }, RoutineView),
    /** Lends the routine the person's sign-in to an MCP server, or takes it back. */
    lendRoutine: async (id: string, server: string, lend: boolean): Promise<void> => {
      await run("routine.lend", { id, server, lend }, Type.Unknown());
    },
  };
}

/** What adding or editing an MCP server sets. Null clears an optional setting. */
export interface McpServerFields {
  readonly title?: string;
  readonly url?: string;
  readonly signIn?: McpSignIn;
  readonly scopes?: readonly string[] | null;
  readonly clientId?: string | null;
  readonly keyHeader?: string | null;
}

/** What a provider sends someone back with, after they sign in to an MCP server. */
export interface McpSignInAnswer {
  readonly state: string;
  readonly code?: string;
  readonly iss?: string;
  readonly error?: string;
}

/** A key or a client secret, with where the page said it goes. */
interface McpSecretToSave {
  readonly secret: string;
  /** The server as the person saw it. */
  readonly url: string;
  readonly signIn: McpSignIn;
  readonly clientId?: string;
  /** For a client secret, the provider's host. */
  readonly provider?: string;
}

/** The outside MCP servers the chat can use (concept/mcp-servers.md), not Dipper's own. */
function mcpCommands(run: Run) {
  const change = async (name: string, input: object): Promise<void> => {
    await run(name, input, McpChanged);
  };
  return {
    /** The workspace's MCP servers, with this person's status and settings for each. */
    listMcpServers: async (): Promise<McpServerList> => run("mcp.list", {}, McpServerList),
    listMcpTools: async (server: string): Promise<McpToolList> =>
      run("mcp.tool.list", { server }, McpToolList),
    addMcpServer: async (server: string, fields: McpServerFields): Promise<void> =>
      change("mcp.server.add", { server, ...fields }),
    editMcpServer: async (server: string, fields: McpServerFields): Promise<void> =>
      change("mcp.server.edit", { server, ...fields }),
    removeMcpServer: async (server: string): Promise<void> =>
      change("mcp.server.remove", { server }),
    /** Sets what the server's tools may do for everyone. */
    setMcpLimit: async (server: string, uses: McpChoiceChange): Promise<void> =>
      change("mcp.limit.set", { server, ...uses }),
    /** Sets what the server's tools may do for this person, within the workspace's limits. */
    setMcpChoice: async (server: string, uses: McpChoiceChange): Promise<void> =>
      change("mcp.choice.set", { server, ...uses }),
    /** Starts a sign-in from a settings page, and gives the provider's page to open. */
    startMcpSignIn: async (server: string, page: McpPage): Promise<string> =>
      (await run("mcp.signin.start", { server, page }, McpSignInStarted)).url,
    finishMcpSignIn: async (answer: McpSignInAnswer): Promise<McpSignedIn> =>
      run("mcp.signin.finish", answer, McpSignedIn),
    signOutOfMcp: async (server: string): Promise<void> => change("mcp.signout", { server }),
    /** The host a client secret would be sent to, to show before it is saved. */
    findMcpProvider: async (server: string): Promise<string> =>
      (await run("mcp.provider.get", { server }, McpProvider)).host,
    /** Saves the shared key or client secret, for the address or the provider the page showed. */
    saveMcpSecret: async (server: string, saved: McpSecretToSave): Promise<void> =>
      change("mcp.secret.set", { server, ...saved }),
    removeMcpSecret: async (server: string): Promise<void> =>
      change("mcp.secret.remove", { server }),
  };
}

function buildStackCommands(run: Run) {
  return {
    ...routineCommands(run),
    ...dataCommands(run),
    ...metricAndDraftCommands(run),
    ...modelAndRawCommands(run),
    ...healthCommands(run),
    ...peopleCommands(run),
    ...tokenCommands(run),
    ...accountCommands(run),
    ...mcpCommands(run),
  };
}

/** The commands "Alert me" on a component makes an alert with. */
export type AlertStartCommands = Pick<
  ReturnType<typeof routineCommands>,
  "checkFromDataset" | "previewCheck" | "createAlert"
>;
export type EmptyTableCommands = ReturnType<typeof emptyTableCommands>;
export type TrimHistoryCommands = ReturnType<typeof trimHistoryCommands>;
export type HealthCommands = ReturnType<typeof healthCommands>;
export type PeopleCommands = ReturnType<typeof peopleCommands>;
export type McpCommands = ReturnType<typeof mcpCommands>;

/** Builds every workspace command outside apps, hubs, and app drafts over api.ts's `run`. */
export function stackCommands(run: Run): ReturnType<typeof buildStackCommands> {
  return buildStackCommands(run);
}
