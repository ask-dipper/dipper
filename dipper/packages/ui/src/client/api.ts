// The web app calls the server here. In chat, host-api.ts asks the host to run a tool.
import {
  AccessResult,
  AddedAnswer,
  type AnswerParts,
  type AppEditOp,
  AppSummary,
  App,
  HomeDesktop,
  HomeWidget,
  type HomeEdit,
  HomeAttention,
  AppSettingsResult,
  AuthRedirect,
  DeviceAuthorization,
  McpClient,
  Session,
  CalendarResult,
  CommandEnvelope as Envelope,
  CustomActionPreview,
  CustomActionRunResult,
  ComponentBundleResult,
  CustomBundleResult,
  CustomPackageView,
  CustomRecord,
  DiscardedApp,
  DOWNLOAD_TIME_LIMIT_MS,
  DraftView,
  DynamicSummaryResult,
  EditedApp,
  ExportedFile,
  FunctionResult,
  HomeMetrics,
  HomeSteps,
  type HomeRange,
  HubSummary,
  LiveHub,
  type Metric,
  MetricList,
  OpenedApp,
  SavedDeck,
  SeenDeck,
  WorkbookCreated,
  type WorkbookOp,
  WorkbookSaved,
  WarehousePreview,
  WarehouseRefresh,
  type WarehouseSource,
  FilterPicker,
  OptionsResult,
  PinnedApp,
  Published,
  PublishedVersion,
  type QueryInput,
  RecentApp,
  RENDER_LIMIT_MS,
  SkillDetail,
  SkillSummary,
  DeckVisitor,
  SlideComments,
  SlideBrandFile,
  SlideImage,
  type CommentAnchor,
  SplitDimensionsResult,
  StackInfo,
  TemplatePreview,
  TemplateSummary,
  ThemeResult,
  UsageStatus,
  WorkspaceSlideLibrary,
  type Look,
  type SharedPerson,
} from "@dipper/core/browser";
import Type, { type Static, type TSchema } from "typebox";
import { Compile } from "typebox/schema";
import { Value } from "typebox/value";
import { aiCommands } from "./ai-api.ts";
import { takeEarlyRead } from "./browser/early-reads.ts";
import { ApiError, parsed, readJson, requestError, successful, UNREADABLE } from "./response.ts";
import {
  datasetAnswer,
  datasetInput,
  homeMetricAnswer,
  queryAnswer,
  type DatasetAnswer,
  type DatasetSelection,
  type HomeMetricAnswer,
  type Inputs,
  type QueryAnswer,
} from "./data-reads.ts";
import { inboxCommands } from "./inbox-api.ts";
import { stackCommands, type AlertStartCommands } from "./stack-api.ts";
import { reportSignedOut } from "./states/sign-in-ended.ts";

/** Cube itself gives up after 2 minutes, so a reply later than this won't come. */
const TIMEOUT_MS = 150_000;
/** A download fails on the server at its own limit. Waiting past it shows that failure. */
const DOWNLOAD_TIMEOUT_MS = DOWNLOAD_TIME_LIMIT_MS + 30_000;
/** A PDF or PNG may wait for the person's last one to finish, and then takes its own time. */
const FILE_TIMEOUT_MS = RENDER_LIMIT_MS + 30_000;

export type { DatasetAnswer, HomeMetricAnswer, Inputs, QueryAnswer } from "./data-reads.ts";
export type { McpClient, Session } from "@dipper/core/browser";

export { ApiError, parsed } from "./response.ts";

/** Better Auth's own routes, where a 401 doesn't mean a sign-in ended. */
const AUTH_PATH = "/api/auth/";

async function getJson(path: string, init: RequestInit = {}): Promise<unknown> {
  return fetchAndRead(path, init, readJson);
}

interface ReplyOptions {
  readonly timeoutMs?: number;
  /** A refusal can still be a command's JSON envelope with the reason inside. */
  readonly envelopes?: boolean;
}

/** Keep the deadline and cancellation active until the response body has been read. */
async function fetchAndRead<T>(
  path: string,
  init: RequestInit,
  read: (response: Response) => Promise<T> | T,
  { timeoutMs = TIMEOUT_MS, envelopes = false }: ReplyOptions = {},
): Promise<T> {
  const deadline = AbortSignal.timeout(timeoutMs);
  const caller = init.signal;
  const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
  if (signal.aborted) {
    throw requestError(signal.reason, signal, deadline, timeoutMs);
  }
  const early = takeEarlyRead(path, init.body);
  const cancel = () => {
    early?.controller.abort(signal.reason);
  };
  if (early) {
    signal.addEventListener("abort", cancel);
  }
  try {
    const response = await (early?.answer ?? fetch(path, { ...init, signal }));
    signal.throwIfAborted();
    await checkStatus(response, path, envelopes);
    const result = await read(response);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    throw requestError(error, signal, deadline, timeoutMs);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

async function checkStatus(response: Response, path: string, envelopes: boolean): Promise<void> {
  if (response.status === 401 && !path.startsWith(AUTH_PATH)) {
    throw await signedOut(response);
  }
  if (!response.ok && !(envelopes && isJson(response))) {
    throw new ApiError(`Dipper's server failed (${String(response.status)}).`);
  }
}

const isJson = (response: Response): boolean =>
  response.headers.get("content-type")?.includes("json") === true;

/**
 * Calls one of Dipper's own routes besides the commands, such as the chat's
 * (packages/server/src/chat.ts), and returns the result in its envelope. A failure throws an
 * ApiError with the server's message and code, whatever the status.
 */
export async function callRoute(
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  body?: object,
  signal?: AbortSignal,
): Promise<unknown> {
  const init = { method, signal: signal ?? null, ...jsonBody(body) };
  return successful(await fetchAndRead(path, init, readJson, { envelopes: true })).result;
}

/** A PDF or PNG that the server draws in a browser. */
export async function renderedFile(path: string, init: RequestInit): Promise<ExportedFile> {
  const body = await fetchAndRead(path, init, readJson, {
    timeoutMs: FILE_TIMEOUT_MS,
    envelopes: true,
  });
  return parsed(ExportedFile, successful(body).result);
}

const jsonBody = (body: object | undefined): RequestInit =>
  body === undefined
    ? {}
    : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) };

interface RouteWatcher {
  readonly onOpen: () => void;
  readonly onDrop: (closed: boolean) => void;
  readonly onMessage: (data: unknown) => void;
}

/** Watches server-sent events, letting the browser reconnect after temporary drops. */
export function watchRoute(path: string, watcher: RouteWatcher): () => void {
  const source = new EventSource(path);
  const probe = new AbortController();
  source.onopen = watcher.onOpen;
  source.onmessage = (event: MessageEvent<unknown>) => {
    watcher.onMessage(event.data);
  };
  source.onerror = () => {
    const closed = source.readyState === EventSource.CLOSED;
    if (closed) {
      // EventSource hides HTTP status. Check only sign-in, without opening a second stream.
      void fetchAndRead(path, { method: "HEAD", signal: probe.signal }, () => undefined, {
        timeoutMs: 5000,
      }).catch(() => undefined);
    }
    watcher.onDrop(closed);
  };
  return () => {
    probe.abort();
    source.close();
  };
}

/**
 * The server answers 401 once the person's sign-in has ended (packages/server/src/person.ts).
 * Tells the page, which asks them to sign in again, and returns the failure to throw.
 */
async function signedOut(response: Response): Promise<ApiError> {
  reportSignedOut();
  const body: unknown = await response.json().catch(() => undefined);
  const error = Value.Check(Envelope, body) && !body.ok ? body.error : undefined;
  return new ApiError(error?.message ?? "Sign in first.", { code: error?.code ?? "forbidden" });
}

/**
 * Runs a command and checks its result against the command's schema. The input goes as JSON, which
 * leaves out a key whose value is undefined.
 */
export async function run<T extends TSchema>(
  name: string,
  input: object,
  schema: T,
  signal?: AbortSignal,
): Promise<Static<T>> {
  return parsed(schema, successful(await post(name, input, signal)).result);
}

/** A command's envelope. A refusal's status isn't 200, and its envelope still says why. */
async function post(
  name: string,
  input: object,
  signal?: AbortSignal,
  timeoutMs = TIMEOUT_MS,
): Promise<unknown> {
  const init = { method: "POST", signal: signal ?? null, ...jsonBody(input) };
  return fetchAndRead(`/api/commands/${name}`, init, readJson, { timeoutMs, envelopes: true });
}

/** `draft: true` for a read of the app's draft, and nothing for the published app. */
const from = (draft: boolean | undefined): { draft?: true } => (draft === true ? { draft } : {});

/** The app and Cube model a read is of: published for both, unless it asks for the app's draft. */
export interface DraftRead {
  readonly draft?: boolean;
  /** Reads the draft over the published Cube model alone, as a publish checks it. */
  readonly publishedCubes?: boolean;
}

const readOf = ({ draft, publishedCubes }: DraftRead): DraftRead => ({
  ...from(draft),
  ...(publishedCubes === true ? { publishedCubes } : {}),
});

interface DatasetReadOptions extends DatasetSelection, DraftRead {
  readonly signal?: AbortSignal;
}

async function runDataset(
  app: string,
  dataset: string,
  inputs: Inputs,
  options: DatasetReadOptions = {},
): Promise<DatasetAnswer> {
  const input = { ...datasetInput(app, dataset, inputs, options), ...readOf(options) };
  return datasetAnswer(successful(await post("dataset.run", input, options.signal)));
}

const catalogResponse = Compile(MetricList);

/** Every metric the person's groups can query, as the Metrics page and search show them. */
async function listMetrics(options?: { readonly include_unlisted?: boolean }): Promise<MetricList> {
  const input = options?.include_unlisted === true ? { include_unlisted: true } : {};
  const { result } = successful(await post("metric.list", input));
  if (!catalogResponse.Check(result)) {
    throw new ApiError(UNREADABLE);
  }
  // A cube's measures usually share all their dimensions. JSON repeats them for every measure.
  // Multi-fact views can offer different lists, so share only complete, identical definitions.
  let previous: Metric["splitBy"] | undefined;
  const metrics = result.metrics.map((metric) => {
    if (previous !== undefined && Value.Equal(metric.splitBy, previous)) {
      return { ...metric, splitBy: previous };
    }
    previous = metric.splitBy;
    return metric;
  });
  return { ...result, metrics };
}

/** A Home tile's values and the time its data is complete up to. */
async function runHomeMetric(metric: string): Promise<HomeMetricAnswer> {
  return homeMetricAnswer(successful(await post("home.metric.run", { metric })));
}

/**
 * Downloads a dataset's CSV, which the server writes while it pages through Cube. A failure
 * before the first line comes as the command's envelope. One after it cuts the connection.
 */
async function downloadCsv(app: string, dataset: string, inputs: Inputs): Promise<DatasetCsv> {
  return fetchAndRead(
    "/api/downloads/dataset",
    { method: "POST", ...jsonBody({ app, dataset, inputs }) },
    async (response) => readCsv(response, `${app}-${dataset}.csv`),
    { timeoutMs: DOWNLOAD_TIMEOUT_MS, envelopes: true },
  );
}

async function readCsv(response: Response, fallback: string): Promise<DatasetCsv> {
  if (response.headers.get("content-type")?.startsWith("text/csv") !== true) {
    successful(await readJson(response));
    throw new ApiError(UNREADABLE);
  }
  const csv = await response.blob().catch((error: unknown) => {
    throw new ApiError("The download stopped before it finished. Try again.", { cause: error });
  });
  const filename = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "");
  return { filename: filename?.[1] ?? fallback, csv };
}

/** A custom component's compiled code: the page its frame opens, and the settings it declares. */
export interface ComponentBundle extends Pick<ComponentBundleResult, "hash" | "options"> {
  readonly frameUrl: string;
}

/**
 * The choices to change on the person's Home, as home.set takes them. Null metrics are the
 * team's, a null range is all dates, and one left out stays as it is.
 */
export interface HomeChange {
  readonly metrics?: readonly string[] | null;
  readonly range?: HomeRange;
}

/** A dataset's CSV, ready to save. */
interface DatasetCsv {
  readonly filename: string;
  readonly csv: Blob;
}

interface AppExport {
  readonly app: string;
  readonly inputs: Inputs;
  readonly format: "pdf" | "png" | "pptx";
  readonly component?: string;
  readonly slide?: string;
}

/** Better Auth's routes (packages/server/src/sign-in.ts). */
async function auth(path: string, body: object): Promise<unknown> {
  return getJson(`/api/auth/${path}`, { method: "POST", ...jsonBody(body) });
}

interface SummaryRequest extends DraftRead {
  readonly app: string;
  readonly component: string;
  readonly inputs: Inputs;
  readonly refresh?: boolean;
  readonly cachedOnly?: boolean;
}

/** The app a chat answer is added to: one that exists, or a new one with this title. */
export type AddTo = { readonly app: string } | { readonly title: string };

/** Who sees an app: a restricted one's groups, or the whole workspace. */
interface Sharing {
  readonly visibility: "restricted" | "workspace";
  readonly groups?: readonly string[];
  readonly people: readonly SharedPerson[];
}

interface AppDetails extends Look {
  readonly title?: string;
  readonly description?: string | undefined;
}

const setApp = async (app: string, settings: object): Promise<AppSummary> =>
  run("app.set", { app, ...settings }, AppSettingsResult);

/** The reply of a publish of several drafts: what is said of an app among them. */
const PublishedTogether = Type.Object({
  published: Type.Array(
    Type.Object({ app: Type.Optional(Type.String()), warning: Type.Optional(Type.String()) }),
  ),
});

/** One value a custom app keeps for the person. */
const CustomPref = Type.Object({ key: Type.String(), value: Type.Unknown() });

const PINS = Type.Array(PinnedApp);

const slideComments = async (verb: string, input: object): Promise<SlideComments> =>
  run(`app.slides.comments.${verb}`, input, SlideComments);

/**
 * Every command the page runs. Tests pass their own. The calls that draw an app take `draft`: true
 * reads the app as its draft would publish it, which only its editors may.
 */
export const api = {
  session: async (): Promise<Session> => parsed(Session, await getJson("/api/session")),
  /**
   * Emails a sign-in link that returns to `back`. A link that fails, used or expired, returns
   * there too, with the reason in ?error=, where the sign-in page shows it.
   */
  emailLink: async (email: string, back: string): Promise<void> => {
    await auth("sign-in/magic-link", {
      email,
      callbackURL: back,
      errorCallbackURL: back,
    });
  },
  /** The address where Google's sign-in starts, which returns to `back`, failed or not. */
  googleUrl: async (back: string): Promise<string> => {
    const body = { provider: "google", callbackURL: back, errorCallbackURL: back };
    return parsed(AuthRedirect, await auth("sign-in/social", body)).url;
  },
  signOut: async (): Promise<void> => {
    parsed(Type.Object({ success: Type.Literal(true) }), await auth("sign-out", {}));
  },
  /**
   * Carries on an app's sign-in, from its signed request, once the person has signed in. Returns
   * where to send the browser: the consent page, or back to the app.
   */
  resumeConnect: async (request: string): Promise<string> =>
    parsed(AuthRedirect, await auth("oauth2/continue", { postLogin: true, oauth_query: request }))
      .url,
  /** The app with this client ID, which asks to act as the person. */
  mcpClient: async (clientId: string): Promise<McpClient> =>
    parsed(
      McpClient,
      await getJson(
        `/api/auth/oauth2/public-client?${new URLSearchParams({ client_id: clientId })}`,
      ),
    ),
  /**
   * Allows or declines the app's request, and returns the app's address to send the browser to.
   * With `scope`, allows only those of the scopes the app asked for.
   */
  answerApp: async (request: string, allow: boolean, scope?: string): Promise<string> =>
    parsed(
      AuthRedirect,
      await auth("oauth2/consent", {
        accept: allow,
        oauth_query: request,
        scope,
      }),
    ).url,
  /** What `dipper login` asks for under this code, which opening it makes this person's to answer. */
  deviceRequest: async (code: string): Promise<DeviceAuthorization> =>
    parsed(
      DeviceAuthorization,
      await getJson(`/api/auth/device?${new URLSearchParams({ user_code: code })}`),
    ),
  /** Allows or declines the CLI that shows this code. */
  answerDevice: async (code: string, allow: boolean): Promise<void> => {
    await auth(allow ? "device/approve" : "device/deny", { userCode: code });
  },
  listApps: async (): Promise<AppSummary[]> => run("app.list", {}, Type.Array(AppSummary)),
  listArchivedApps: async (): Promise<AppSummary[]> =>
    run("app.list", { archived: true }, Type.Array(AppSummary)),
  restoreApp: async (app: string): Promise<AppSummary> => setApp(app, { archived: false }),
  listPins: async (): Promise<PinnedApp[]> => run("pin.list", {}, PINS),
  recentApps: async (): Promise<RecentApp[]> => run("app.recent", {}, Type.Array(RecentApp)),
  /** The app, or who archived it and when. Either says what the person may do with it. */
  getApp: async (app: string): Promise<OpenedApp> => run("app.get", { app }, OpenedApp),
  summary: async (
    { cachedOnly, ...request }: SummaryRequest,
    signal?: AbortSignal,
  ): Promise<DynamicSummaryResult> =>
    run(
      cachedOnly === true ? "app.summary.get" : "app.summary",
      request,
      DynamicSummaryResult,
      signal,
    ),
  getCustomApp: async (app: string, draft?: boolean): Promise<CustomPackageView> =>
    run("app.custom.get", { app, ...from(draft) }, CustomPackageView),
  bundleCustomApp: async (
    app: string,
    draft?: boolean,
  ): Promise<CustomBundleResult & { readonly frameUrl?: string }> => {
    const bundle = await run("app.custom.bundle", { app, ...from(draft) }, CustomBundleResult);
    return {
      ...bundle,
      frameUrl: `/api/custom-apps/${encodeURIComponent(app)}/frame?v=${encodeURIComponent(bundle.hash)}${draft === true ? "&draft=1" : ""}`,
    };
  },
  bundleComponent: async (
    app: string,
    component: string,
    { draft, reads }: { readonly draft?: boolean; readonly reads?: string } = {},
  ): Promise<ComponentBundle> => {
    const { hash, options } = await run(
      "app.component.bundle",
      { app, component, ...from(draft), ...(reads === undefined ? {} : { reads }) },
      ComponentBundleResult,
    );
    const path = `/api/app-components/${encodeURIComponent(app)}/${encodeURIComponent(component)}/frame`;
    const query = `v=${encodeURIComponent(hash)}${draft === true ? "&draft=1" : ""}`;
    return { hash, options, frameUrl: `${path}?${query}` };
  },
  runCustomDataset: async (
    app: string,
    dataset: string,
    inputs: Inputs,
    draft?: boolean,
  ): Promise<DatasetAnswer> =>
    datasetAnswer(
      successful(await post("app.custom.dataset", { app, dataset, inputs, ...from(draft) })),
    ),
  runCustomQuery: async (app: string, query: QueryInput, draft?: boolean): Promise<QueryAnswer> =>
    queryAnswer(successful(await post("app.custom.query", { app, query, ...from(draft) }))),
  runCustomFunction: async (
    app: string,
    name: string,
    params: Readonly<Record<string, unknown>>,
    options?: { readonly draft?: boolean; readonly signal?: AbortSignal },
  ): Promise<FunctionResult> =>
    run(
      "app.custom.function",
      { app, name, params, ...from(options?.draft) },
      FunctionResult,
      options?.signal,
    ),
  previewCustomAction: async (
    app: string,
    command: string,
    input: Readonly<Record<string, unknown>>,
    draft?: boolean,
  ): Promise<CustomActionPreview> =>
    run("app.custom.action.preview", { app, command, input, ...from(draft) }, CustomActionPreview),
  runCustomAction: async (
    app: string,
    command: string,
    input: Readonly<Record<string, unknown>>,
  ): Promise<CustomActionRunResult> =>
    run("app.custom.action.run", { app, command, input, confirmed: true }, CustomActionRunResult),
  getCustomPref: async (app: string, key: string, draft?: boolean): Promise<unknown> =>
    (await run("app.custom.pref.get", { app, key, ...from(draft) }, CustomPref)).value,
  setCustomPref: async (
    app: string,
    key: string,
    value: unknown,
    draft?: boolean,
  ): Promise<unknown> =>
    (await run("app.custom.pref.set", { app, key, value, ...from(draft) }, CustomPref)).value,
  findAppRecords: async (
    app: string,
    table: string,
    options?: {
      readonly filter?: Readonly<Record<string, unknown>>;
      readonly limit?: number;
      readonly offset?: number;
      readonly draft?: boolean;
    },
  ): Promise<{ readonly records: CustomRecord[]; readonly total: number }> => {
    const { records, total } = await run(
      "app.table.find",
      {
        app,
        table,
        filter: options?.filter,
        limit: options?.limit,
        offset: options?.offset,
        ...from(options?.draft),
      },
      Type.Object({
        app: Type.String(),
        table: Type.String(),
        scope: Type.Enum(["live", "draft"]),
        records: Type.Array(CustomRecord),
        total: Type.Integer(),
      }),
    );
    return { records, total };
  },
  insertAppRecord: async (
    app: string,
    table: string,
    record: Readonly<Record<string, unknown>>,
    draft?: boolean,
  ): Promise<CustomRecord> =>
    run("app.table.insert", { app, table, record, ...from(draft) }, CustomRecord),
  updateAppRecord: async (
    app: string,
    table: string,
    id: string,
    patch: Readonly<Record<string, unknown>>,
    options?: { readonly version?: number; readonly draft?: boolean },
  ): Promise<CustomRecord> =>
    run(
      "app.table.update",
      { app, table, id, patch, version: options?.version, ...from(options?.draft) },
      CustomRecord,
    ),
  deleteAppRecord: async (
    app: string,
    table: string,
    id: string,
    draft?: boolean,
  ): Promise<{ readonly deleted: true; readonly id: string }> =>
    run(
      "app.table.delete",
      { app, table, id, ...from(draft) },
      Type.Object({ deleted: Type.Literal(true), id: Type.String() }),
    ),
  createWorkbook: async (app: string, title: string): Promise<Static<typeof WorkbookCreated>> =>
    run("app.create", { app, title, kind: "spreadsheet" }, WorkbookCreated),
  /** Starts the draft of a notebook with no steps. */
  createAnalysis: async (app: string, title: string): Promise<{ readonly path: string }> =>
    run("app.create", { app, title, kind: "notebook" }, Type.Object({ path: Type.String() })),
  previewWorkbook: async (
    app: string,
    revision: number,
    source: WarehouseSource,
    signal?: AbortSignal,
  ): Promise<WarehousePreview> =>
    run("app.workbook.preview", { app, revision, source }, WarehousePreview, signal),
  refreshWorkbook: async (
    app: string,
    sheetId: string,
    revision: number,
    confirm?: string,
  ): Promise<WarehouseRefresh> =>
    run("app.workbook.refresh", { app, sheetId, revision, confirm }, WarehouseRefresh),
  editWorkbook: async (app: string, revision: number, ops: WorkbookOp[]): Promise<WorkbookSaved> =>
    run("app.workbook.edit", { app, revision, ops }, WorkbookSaved),
  setAppDetails: async (app: string, details: AppDetails): Promise<AppSummary> =>
    setApp(app, {
      ...details,
      ...("description" in details ? { description: details.description ?? null } : {}),
      ...("color" in details ? { color: details.color ?? null } : {}),
    }),
  /** A spreadsheet saves its instructions at once. Null removes them. */
  setSpreadsheetInstructions: async (
    app: string,
    instructions: string | null,
  ): Promise<AppSummary> => setApp(app, { instructions }),
  /** Changes the instructions in the app's draft at the version read, or starts one at 0. */
  draftInstructions: async (
    app: string,
    text: string | null,
    { custom, version }: { readonly custom: boolean; readonly version: number },
  ): Promise<DraftView | SavedDeck> =>
    custom
      ? run("app.custom.edit", { app, version, instructions: text }, EditedApp)
      : run(
          "app.edit",
          { app, version, ops: [{ op: "app.instructions", text }] },
          Type.Union([SavedDeck, EditedApp]),
        ),
  setAppFolder: async (app: string, folder: string | null): Promise<AppSummary> =>
    setApp(app, { folder }),
  /** Renames a folder for everyone, with every app in it. */
  renameFolder: async (folder: string, to: string): Promise<void> => {
    await run("app.folder.rename", { folder, to }, Type.Object({ folder: Type.String() }));
  },
  setAppVisibility: async (app: string, sharing: Sharing): Promise<AppSummary> =>
    setApp(app, sharing),
  setAppOwner: async (app: string, owner: string): Promise<AppSummary> => setApp(app, { owner }),
  lockApp: async (app: string): Promise<AppSummary> => setApp(app, { locked: true }),
  unlockApp: async (app: string): Promise<AppSummary> => setApp(app, { locked: false }),
  archiveApp: async (app: string): Promise<AppSummary> => setApp(app, { archived: true }),
  pinApp: async (app: string): Promise<PinnedApp[]> => run("pin.add", { app }, PINS),
  unpinApp: async (app: string): Promise<PinnedApp[]> => run("pin.remove", { app }, PINS),
  /** The groups an app can name, and for an admin the people who could own it. */
  getAccess: async (): Promise<AccessResult> => run("access.get", {}, AccessResult),
  /** Adds a chat answer to the app's draft, and returns the draft with the new component's ID. */
  addAnswer: async (to: AddTo, answer: AnswerParts): Promise<AddedAnswer> =>
    run("app.add_answer", { ...to, answer }, AddedAnswer),
  /** The app's draft as Review shows it. Fails with not_found when the app has none. */
  getDraft: async (app: string, publishedCubes = false): Promise<DraftView> =>
    run(
      "draft.get",
      { kind: "app", name: app, ...(publishedCubes ? { publishedCubes } : {}) },
      DraftView,
    ),
  /** Undoes the change with this id, or the person's own most recent change without one. */
  undoChange: async (app: string, change?: string): Promise<DraftView> =>
    run("draft.undo", { kind: "app", name: app, change }, DraftView),
  /** Makes the ops' changes together in the draft as it is now. Starts the draft if there is none. */
  editApp: async (app: string, ops: readonly AppEditOp[]): Promise<DraftView> =>
    run("app.edit", { app, ops }, EditedApp),
  /** Saves the ops' changes to a slide deck, for everyone who can open it. All or none are kept. */
  editDeck: async (app: string, ops: readonly AppEditOp[]): Promise<SavedDeck> =>
    run("app.edit", { app, ops }, SavedDeck),
  /** Publishes the draft at the version the person looked at. A draft that changed since is refused. */
  publishDraft: async (
    app: string,
    version: number,
    /** The saved checks the person accepted, though they failed on live data or couldn't run. */
    acknowledge: readonly string[] = [],
  ): Promise<Published> =>
    run(
      "draft.publish",
      {
        kind: "app",
        name: app,
        version,
        ...(acknowledge.length === 0 ? {} : { acknowledge }),
      },
      Published,
    ),
  /** Publishes the draft in one commit with the cube drafts it needs, each at the version shown. */
  publishWithDrafts: async (
    app: string,
    version: number,
    needed: NonNullable<NonNullable<DraftView["cubeDrafts"]>["needed"]>,
  ): Promise<{ warning?: string | undefined }> => {
    const drafts = [...needed, { kind: "app", name: app, version }];
    const { published } = await run("draft.publish", { drafts }, PublishedTogether);
    return { warning: published.find((each) => each.app === app)?.warning };
  },
  /** Runs a custom app's saved checks on the draft version the person sees, then reads it again. */
  testDraft: async (app: string, version: number): Promise<DraftView> => {
    // The checks run one after another, and may wait for a browser like a file does.
    successful(await post("app.custom.test", { app, version }, undefined, FILE_TIMEOUT_MS));
    return run("draft.get", { kind: "app", name: app }, DraftView);
  },
  /** Discards the draft at the version the person saw. A draft that changed since is refused. */
  discardDraft: async (app: string, version: number): Promise<void> => {
    await run("draft.discard", { kind: "app", name: app, version }, DiscardedApp);
  },
  /** Each published version, newest first. */
  appHistory: async (app: string): Promise<PublishedVersion[]> =>
    run("version.list", { kind: "app", name: app }, Type.Array(PublishedVersion)),
  /**
   * Puts an earlier version into the draft, or saves it at once for a slide deck. `replacing` is the version of the draft whose changes
   * the person agreed to discard first. A draft that changed since is refused.
   */
  restoreVersion: async (
    app: string,
    commit: string,
    replacing?: number,
  ): Promise<DraftView | SavedDeck> =>
    run(
      "version.restore",
      {
        kind: "app",
        name: app,
        commit,
        ...(replacing === undefined ? {} : { replace: true, version: replacing }),
      },
      Type.Union([SavedDeck, DraftView]),
    ),
  listTemplates: async (): Promise<TemplateSummary[]> =>
    run("app.template.list", {}, Type.Array(TemplateSummary)),
  templatePreview: async (template: string, dark: boolean): Promise<TemplatePreview> =>
    run("app.template.preview", { template, dark }, TemplatePreview),
  listHubs: async (): Promise<HubSummary[]> => run("hub.list", {}, Type.Array(HubSummary)),
  /** The hub with the tabs the person can open. */
  getHub: async (hub: string): Promise<LiveHub> => run("hub.get", { hub }, LiveHub),
  pinHub: async (hub: string): Promise<PinnedApp[]> => run("pin.add", { hub }, PINS),
  unpinHub: async (hub: string): Promise<PinnedApp[]> => run("pin.remove", { hub }, PINS),
  listMetrics,
  getHomeLayout: async (): Promise<HomeDesktop> => run("home.layout.get", {}, HomeDesktop),
  editHomeLayout: async (
    { version, starterVersion }: Pick<HomeDesktop, "version" | "starterVersion">,
    changes: HomeEdit[],
  ): Promise<HomeDesktop> =>
    run("home.layout.edit", { version, starterVersion, changes }, HomeDesktop),
  setHomeStarter: async ({
    version,
    starterVersion,
  }: Pick<HomeDesktop, "version" | "starterVersion">): Promise<HomeDesktop> =>
    run("home.starter.set", { version, starterVersion }, HomeDesktop),
  listHomeWidgets: async (): Promise<HomeWidget[]> =>
    run("home.widget.list", {}, Type.Array(HomeWidget)),
  getHomeWidget: async (app: string, component: string): Promise<App> =>
    run("home.widget.get", { app, component }, App),
  homeAttention: async (): Promise<HomeAttention> => run("home.attention.list", {}, HomeAttention),
  getHomeSteps: async (): Promise<HomeSteps> => run("home.steps.get", {}, HomeSteps),
  homeRecent: async (): Promise<RecentApp[]> =>
    run("app.recent", { hubs: true }, Type.Array(RecentApp)),
  /** The metrics on the person's Home, and the days their number tiles cover. */
  listHomeMetrics: async (): Promise<HomeMetrics> => run("home.metric.list", {}, HomeMetrics),
  /** One metric's number as its tile on Home shows it. */
  runHomeMetric,
  /** Reads every tile some person's Home shows into the Home mirror now. */
  refreshHome: async (): Promise<unknown> => run("home.mirror.refresh", {}, Type.Unknown()),
  /** Changes the metrics or the dates on the person's own Home. */
  setHome: async (
    change: HomeChange,
    expected?: Pick<HomeDesktop, "version" | "starterVersion">,
  ): Promise<HomeMetrics> =>
    run("home.set", { ...change, ...(expected ? { expected } : {}) }, HomeMetrics),
  /** The skills the person can run, by name, for the chat's / menu, search, and the Skills page. */
  listSkills: async (input?: { include_off?: boolean }): Promise<SkillSummary[]> =>
    run("skill.list", input ?? {}, Type.Array(SkillSummary)),
  /** One skill's instructions, inputs, output, and saved details. */
  getSkill: async (name: string, options?: { saved?: true }): Promise<SkillDetail> =>
    run("skill.get", options?.saved === true ? { name, saved: true } : { name }, SkillDetail),
  /** Saves a personal skill (or a copy of another skill under a new name). */
  saveSkill: async (input: {
    name: string;
    text: string;
    version?: number;
  }): Promise<{ version: number; warnings: string[] }> =>
    run(
      "skill.save",
      input,
      Type.Object({ version: Type.Integer(), warnings: Type.Array(Type.String()) }),
    ),
  /** Switches a personal, workspace, or built-in skill on or off. */
  switchSkill: async (name: string, enabled: boolean): Promise<{ enabled: boolean }> =>
    run("skill.switch", { name, enabled }, Type.Object({ enabled: Type.Boolean() })),
  /** Publishes a skill into skills/<name>/SKILL.md in the client repo. */
  publishSkill: async (name: string, text: string): Promise<{ file: string; warnings: string[] }> =>
    run(
      "skill.publish",
      { name, text },
      Type.Object({ file: Type.String(), warnings: Type.Array(Type.String()) }),
    ),
  /** Removes a personal or workspace skill. */
  removeSkill: async (name: string): Promise<{ name: string }> =>
    run("skill.remove", { name }, Type.Object({ name: Type.String() })),
  theme: async (): Promise<ThemeResult> => run("theme.get", {}, ThemeResult),
  /** This month's AI model spend against the client's caps, by person for an admin. */
  usageStatus: async (): Promise<UsageStatus> => run("usage.status", {}, UsageStatus),
  /** The app and connector library versions running this workspace. */
  getStack: async (refresh = false): Promise<StackInfo> =>
    run("stack.get", refresh ? { refresh: true } : {}, StackInfo),
  calendar: async (): Promise<CalendarResult> => run("calendar.get", {}, CalendarResult),
  runDataset,
  /** Runs a notebook's step, or all of them, in its draft or as published. */
  runAnalysis: async (app: string, step?: string, draft?: boolean): Promise<unknown> =>
    run(
      "analysis.run",
      { app, ...from(draft), ...(step === undefined ? {} : { step }) },
      Type.Object({ ran: Type.Array(Type.String()) }),
    ),
  listSplitDimensions: async (
    app: string,
    dataset: string,
    read: DraftRead = {},
  ): Promise<SplitDimensionsResult> =>
    run("dataset.dimensions", { app, dataset, ...readOf(read) }, SplitDimensionsResult),
  filters: async (app: string, read: DraftRead = {}): Promise<FilterPicker> =>
    run("app.filters", { app, ...readOf(read) }, FilterPicker),
  options: async (
    app: string,
    input: string,
    { search, ...read }: DraftRead & { readonly search?: string } = {},
  ): Promise<OptionsResult> =>
    run(
      "input.options",
      { app, input, ...(search === undefined ? {} : { search }), ...readOf(read) },
      OptionsResult,
    ),
  exportDataset: downloadCsv,
  exportApp: async (request: AppExport): Promise<ExportedFile> =>
    renderedFile("/api/commands/export.app", { method: "POST", ...jsonBody(request) }),
  getSlideBrand: async (): Promise<WorkspaceSlideLibrary> =>
    run("app.slides.brand.get", {}, WorkspaceSlideLibrary),
  saveSlideBrand: async (library: WorkspaceSlideLibrary): Promise<WorkspaceSlideLibrary> =>
    run("app.slides.brand.save", { library }, WorkspaceSlideLibrary),
  addSlideBrandFile: async (
    file: Pick<SlideBrandFile, "name" | "dataUrl">,
  ): Promise<SlideBrandFile> => run("app.slides.brand.files.add", { ...file }, SlideBrandFile),
  addSlideBrandFont: async (
    file: Pick<SlideBrandFile, "name" | "dataUrl">,
  ): Promise<WorkspaceSlideLibrary> =>
    run("app.slides.brand.fonts.add", { ...file }, WorkspaceSlideLibrary),
  getSlideBrandFile: async (id: string): Promise<SlideBrandFile> =>
    run("app.slides.brand.files.get", { id }, SlideBrandFile),
  getSlideImage: async (app: string, id: string): Promise<SlideImage> =>
    run("app.slides.images.get", { app, id }, SlideImage),
  addSlideImage: async (
    app: string,
    picture: Pick<SlideImage, "name" | "dataUrl">,
  ): Promise<SlideImage> => run("app.slides.images.add", { app, ...picture }, SlideImage),
  listSlideComments: async (app: string): Promise<SlideComments> => slideComments("list", { app }),
  addSlideComment: async (
    app: string,
    comment: {
      readonly anchor: CommentAnchor;
      readonly text: string;
      readonly aimedAtDipper: boolean;
    },
  ): Promise<SlideComments> => slideComments("add", { app, ...comment }),
  replyToSlideComment: async (app: string, thread: string, text: string): Promise<SlideComments> =>
    slideComments("reply", { app, thread, text }),
  resolveSlideComment: async (
    app: string,
    thread: string,
    resolved: boolean,
  ): Promise<SlideComments> => slideComments("resolve", { app, thread, resolved }),
  editSlideComment: async (
    app: string,
    thread: string,
    message: string,
    text: string,
  ): Promise<SlideComments> => slideComments("edit", { app, thread, message, text }),
  deleteSlideComment: async (
    app: string,
    thread: string,
    message: string,
  ): Promise<SlideComments> => slideComments("delete", { app, thread, message }),
  seeSlideComments: async (app: string, thread: string): Promise<SlideComments> =>
    slideComments("seen", { app, thread }),
  /** Everyone a comment on the deck can name. */
  slidePeople: async (app: string): Promise<string[]> =>
    (await run("app.slides.people", { app }, Type.Object({ people: Type.Array(Type.String()) })))
      .people,
  /** Says where the person is in the deck, and reads who else has it open, and its comments. */
  hereOnSlide: async (
    app: string,
    where: Omit<DeckVisitor, "email"> & { readonly seen?: string },
  ): Promise<SlideComments & { readonly people: DeckVisitor[]; readonly deck?: SeenDeck }> =>
    run(
      "app.slides.here",
      { app, ...where },
      Type.Object({
        ...SlideComments.properties,
        people: Type.Array(DeckVisitor),
        deck: Type.Optional(SeenDeck),
      }),
    ),
  ...stackCommands(run),
  ...inboxCommands(run),
  ...aiCommands(run),
};

export type Api = Readonly<typeof api>;

/** What custom code may ask Dipper for, a custom app's or a card's. */
export type BridgeApi = Pick<
  Api,
  | "runCustomDataset"
  | "runCustomQuery"
  | "runCustomFunction"
  | "previewCustomAction"
  | "runCustomAction"
  | "getCustomPref"
  | "setCustomPref"
  | "findAppRecords"
  | "insertAppRecord"
  | "updateAppRecord"
  | "deleteAppRecord"
  | "session"
>;

/**
 * The commands an app draws with. A view in a chat has no exports, so it shows no buttons.
 */
export type AppApi = Pick<Api, "runDataset" | "options"> &
  Partial<
    Pick<
      Api,
      | "summary"
      | "filters"
      | "listCubes"
      | "exportDataset"
      | "exportApp"
      | "listApps"
      | "getApp"
      | "listMetrics"
      | "listSplitDimensions"
      | "bundleComponent"
    > &
      BridgeApi &
      AlertStartCommands
  > & {
    /** What cards' code asks through while a draft wraps the published reads. */
    readonly bridge?: BridgeApi;
    /** The underlying API when a draft wraps published reads on the same app page. */
    readonly datasetSource?: AppApi;
  };
