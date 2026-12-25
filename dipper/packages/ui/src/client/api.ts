// The only browser module that calls Dipper's server, with fetch on the web page (oxlint.config.ts)
// and through the host's MCP tools in a chat. Every reply is checked against a schema before the
// page uses it.
import {
  AccessResult,
  AddedAnswer,
  type AnswerParts,
  type AppOp,
  AppSummary,
  App,
  HomeDesktop,
  HomeWidget,
  type HomeEdit,
  HomeNews,
  HomeGreeting,
  HomeAttention,
  AppSettingsResult,
  AuthRedirect,
  DeviceAuthorization,
  McpClient,
  Session,
  CalendarResult,
  CommandEnvelope as Envelope,
  CreatedApp,
  CustomActionPreview,
  CustomActionRunResult,
  ComponentBundleResult,
  CustomBundleResult,
  CustomPackageView,
  CustomPythonResult,
  CustomRecord,
  DatasetResult,
  type DatasetSlice,
  DiscardedApp,
  DOWNLOAD_TIME_LIMIT_MS,
  DraftView,
  DynamicSummaryResult,
  EditedApp,
  Event,
  ExportedFile,
  HomeMetricResult,
  HomeMetrics,
  HomeOffers,
  type HomeRange,
  HubSummary,
  LiveHub,
  type Metric,
  MetricList,
  OpenedApp,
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
  QueryResult,
  RecentApp,
  RENDER_LIMIT_MS,
  SkillSummary,
  SplitDimensionsResult,
  StackInfo,
  Term,
  ThemeResult,
  UsageStatus,
  type Look,
} from "@dipper/core/browser";
import Type, { type Static, type TSchema } from "typebox";
import { Compile } from "typebox/schema";
import { Value } from "typebox/value";
import { aiCommands } from "./ai-api.ts";
import { takeEarlyRead } from "./browser/early-reads.ts";
import { ApiError, parsed, UNREADABLE } from "./response.ts";
import { inboxCommands } from "./inbox-api.ts";
import { stackCommands, type AlertStartCommands } from "./stack-api.ts";
import { reportSignedOut } from "./states/sign-in-ended.ts";

/** Cube itself gives up after 2 minutes, so a reply later than this won't come. */
const TIMEOUT_MS = 150_000;
/** A download fails on the server at its own limit. Waiting past it shows that failure. */
const DOWNLOAD_TIMEOUT_MS = DOWNLOAD_TIME_LIMIT_MS + 30_000;
/** A PDF or PNG may wait for the person's last one to finish, and then takes its own time. */
const FILE_TIMEOUT_MS = RENDER_LIMIT_MS + 30_000;

export type { McpClient, Session } from "@dipper/core/browser";

export { ApiError, parsed } from "./response.ts";

/** Better Auth's own routes, where a 401 doesn't mean a sign-in ended. */
const AUTH_PATH = "/api/auth/";

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch((cause: unknown) => {
    throw new ApiError(UNREADABLE, { cause });
  });
}

async function getJson(path: string, init?: RequestInit): Promise<unknown> {
  return readJson(await fetchOrFail(path, init, TIMEOUT_MS));
}

/** The reply, which index.html may have asked for already. */
const replyTo = async (path: string, init: RequestInit): Promise<Response> =>
  takeEarlyRead(path, init.body) ?? fetch(path, init);

/**
 * A reply with a good status, or with `envelopes`, any reply in JSON. Throws an ApiError when there
 * is none in time.
 */
async function fetchOrFail(
  path: string,
  init: RequestInit | undefined,
  timeoutMs: number,
  envelopes = false,
): Promise<Response> {
  const deadline = AbortSignal.timeout(timeoutMs);
  const caller = init?.signal ?? undefined;
  const signal = caller === undefined ? deadline : AbortSignal.any([caller, deadline]);
  const response = await replyTo(path, { ...init, signal }).catch((error: unknown) => {
    throw requestError(error, signal, deadline, timeoutMs);
  });
  if (response.status === 401 && !path.startsWith(AUTH_PATH)) {
    throw await signedOut(response);
  }
  if (!response.ok && !(envelopes && isJson(response))) {
    throw new ApiError(`Dipper's server failed (${String(response.status)}).`);
  }
  return response;
}

function requestError(
  cause: unknown,
  signal: AbortSignal,
  deadline: AbortSignal,
  timeoutMs: number,
): ApiError {
  if (!signal.aborted) {
    return new ApiError("Can't reach Dipper's server.", { cause });
  }
  const timedOut = deadline.aborted && signal.reason === deadline.reason;
  return new ApiError(
    timedOut
      ? `Dipper didn't answer within ${String(timeoutMs / 1000)} seconds.`
      : "The request was canceled.",
    { cause },
  );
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
  return successful(await readJson(await fetchOrFail(path, init, TIMEOUT_MS, true))).result;
}

/** A PDF or PNG that the server draws in a browser. */
export async function renderedFile(path: string, init: RequestInit): Promise<ExportedFile> {
  const response = await fetchOrFail(path, init, FILE_TIMEOUT_MS, true);
  return parsed(ExportedFile, successful(await readJson(response)).result);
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
      void fetchOrFail(path, { method: "HEAD", signal: probe.signal }, 5000).catch(() => undefined);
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

/** A successful command envelope, or an ApiError with the command's message. */
function successful(body: unknown): Extract<Static<typeof Envelope>, { ok: true }> {
  const envelope = parsed(Envelope, body);
  if (!envelope.ok) {
    throw new ApiError(envelope.error.message, { code: envelope.error.code });
  }
  return envelope;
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
  return readJson(await fetchOrFail(`/api/commands/${name}`, init, timeoutMs, true));
}

/** `draft: true` for a read of the app's draft, and nothing for the published app. */
const from = (draft: boolean | undefined): { draft?: true } => (draft === true ? { draft } : {});

/** How a dataset is read: from the app's draft, split for sparkline/ad-hoc tree, or sliced. */
interface DatasetReadOptions {
  readonly draft?: boolean;
  readonly sparkline?: boolean;
  readonly splitBy?: string;
  readonly slice?: readonly DatasetSlice[];
  readonly signal?: AbortSignal;
}

// Check every cell of up to 10,000 rows per period without walking the schema for each one.
// TypeBox interprets it instead when the host disallows code generation.
const datasetResponse = Compile(DatasetResult);

/** The same dataset reply reaches an app on the web and in an MCP host. */
export function datasetAnswer({
  result,
  asOf,
}: { readonly result: unknown } & AsOf): DatasetAnswer {
  if (!datasetResponse.Check(result)) {
    throw new ApiError(UNREADABLE);
  }
  return asOf === undefined ? result : { ...result, asOf };
}

/** A custom app's ad-hoc query reply, with the time its data is complete up to, as a dataset's. */
export function queryAnswer({ result, asOf }: { readonly result: unknown } & AsOf): QueryAnswer {
  const rows = parsed(QueryResult, result);
  return asOf === undefined ? rows : { ...rows, asOf };
}

/** A dataset's result, with the time its data is complete up to when the command says. */
async function runDataset(
  app: string,
  dataset: string,
  inputs: Inputs,
  { draft, sparkline, splitBy, slice, signal }: DatasetReadOptions = {},
): Promise<DatasetAnswer> {
  const input = {
    app,
    dataset,
    inputs,
    ...from(draft),
    ...(sparkline === true ? { sparkline } : {}),
    ...(splitBy === undefined ? {} : { splitBy }),
    ...(slice === undefined ? {} : { slice }),
  };
  return datasetAnswer(successful(await post("dataset.run", input, signal)));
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
  const { result, asOf } = successful(await post("home.metric.run", { metric }));
  const value = parsed(HomeMetricResult, result);
  return asOf === undefined ? value : { ...value, asOf };
}

/**
 * Downloads a dataset's CSV, which the server writes while it pages through Cube. A failure
 * before the first line comes as the command's envelope. One after it cuts the connection.
 */
async function downloadCsv(app: string, dataset: string, inputs: Inputs): Promise<DatasetCsv> {
  const response = await fetchOrFail(
    "/api/downloads/dataset",
    { method: "POST", ...jsonBody({ app, dataset, inputs }) },
    DOWNLOAD_TIMEOUT_MS,
    true,
  );
  if (response.headers.get("content-type")?.startsWith("text/csv") !== true) {
    successful(await readJson(response));
    throw new ApiError("Dipper's server sent a reply the page can't read.");
  }
  const csv = await response.blob().catch((error: unknown) => {
    throw new ApiError("The download stopped before it finished. Try again.", { cause: error });
  });
  const filename = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "");
  return { filename: filename?.[1] ?? `${app}-${dataset}.csv`, csv };
}

export type Inputs = Readonly<Record<string, unknown>>;

/**
 * The time up to which a result's data is known to be complete, as an ISO instant: null when that
 * isn't known, and left out where the surface doesn't say.
 */
interface AsOf {
  readonly asOf?: string | null;
}

export type DatasetAnswer = DatasetResult & AsOf;

/** A custom component's compiled code: the page its frame opens, and the settings it declares. */
export interface ComponentBundle extends Pick<ComponentBundleResult, "hash" | "options"> {
  readonly frameUrl: string;
}

/** An ad-hoc query's rows, as dipper.query returns them to a custom app. */
export type QueryAnswer = QueryResult & AsOf;

/** A Home tile's number, with its value on each day of both periods. */
export type HomeMetricAnswer = HomeMetricResult & AsOf;

/**
 * The choices to change on the person's Home, as home.set takes them. Null puts one back to the
 * default, and one left out stays as it is.
 */
export interface HomeChange {
  readonly metrics?: readonly string[] | null;
  readonly range?: HomeRange | null;
}

/** A dataset's CSV, ready to save. */
interface DatasetCsv {
  readonly filename: string;
  readonly csv: Blob;
}

/** Days to list events between, as YYYY-MM-DD. A side left out is open. */
export interface EventRange {
  readonly from?: string;
  readonly to?: string;
}

interface AppExport {
  readonly app: string;
  readonly inputs: Inputs;
  readonly format: "pdf" | "png";
  readonly component?: string;
}

/** Better Auth's routes (packages/server/src/sign-in.ts). */
async function auth(path: string, body: object): Promise<unknown> {
  return getJson(`/api/auth/${path}`, { method: "POST", ...jsonBody(body) });
}

interface SummaryRequest {
  readonly app: string;
  readonly component: string;
  readonly inputs: Inputs;
  readonly draft?: boolean;
  readonly refresh?: boolean;
  readonly cachedOnly?: boolean;
}

/** The app a chat answer is added to: one that exists, or a new one with this title. */
export type AddTo = { readonly app: string } | { readonly title: string };

/** Who sees an app: a restricted one's groups, or the whole workspace. */
interface Sharing {
  readonly visibility: "restricted" | "workspace";
  readonly groups?: readonly string[];
}

const setApp = async (app: string, settings: object): Promise<AppSummary> =>
  run("app.set", { app, ...settings }, AppSettingsResult);

/** One value a custom app keeps for the person. */
const CustomPref = Type.Object({ key: Type.String(), value: Type.Unknown() });

const PINS = Type.Array(PinnedApp);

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
  bundleShared: async (name: string): Promise<ComponentBundle> => {
    const { hash, options } = await run(
      "app.component.shared.bundle",
      { name },
      ComponentBundleResult,
    );
    const path = `/api/app-components/${encodeURIComponent(name)}/frame`;
    return { hash, options, frameUrl: `${path}?v=${encodeURIComponent(hash)}` };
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
  runCustomPython: async (
    app: string,
    fn: string,
    input: unknown,
    options?: { readonly draft?: boolean; readonly signal?: AbortSignal },
  ): Promise<CustomPythonResult> =>
    run(
      "app.python.run",
      { app, fn, input, ...from(options?.draft) },
      CustomPythonResult,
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
      readonly draft?: boolean;
    },
  ): Promise<CustomRecord[]> =>
    (
      await run(
        "app.table.find",
        {
          app,
          table,
          filter: options?.filter,
          limit: options?.limit,
          ...from(options?.draft),
        },
        Type.Object({
          app: Type.String(),
          table: Type.String(),
          scope: Type.Enum(["live", "draft"]),
          records: Type.Array(CustomRecord),
        }),
      )
    ).records,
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
  createDocument: async (app: string, title: string): Promise<Static<typeof CreatedApp>> =>
    run("app.create", { app, title, document: true }, CreatedApp),
  createWorkbook: async (app: string, title: string): Promise<Static<typeof WorkbookCreated>> =>
    run("app.workbook.create", { app, title }, WorkbookCreated),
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
  renameApp: async (app: string, title: string): Promise<AppSummary> => setApp(app, { title }),
  setAppDescription: async (app: string, description: string | null): Promise<AppSummary> =>
    setApp(app, { description }),
  // The picker sets both: one it leaves out goes back to the plain one.
  setAppIcon: async (app: string, { icon, color }: Look): Promise<AppSummary> =>
    setApp(app, { icon: icon ?? null, color: color ?? null }),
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
  getDraft: async (app: string): Promise<DraftView> => run("app.draft.get", { app }, DraftView),
  /** Undoes the change with this id, or the person's own most recent change without one. */
  undoChange: async (app: string, change?: string): Promise<DraftView> =>
    run("app.draft.undo", { app, change }, DraftView),
  /** Makes the ops' changes together in the draft as it is now. Starts the draft if there is none. */
  editApp: async (app: string, ops: readonly AppOp[]): Promise<DraftView> =>
    run("app.edit", { app, ops }, EditedApp),
  /** Publishes the draft at the version the person looked at. A draft that changed since is refused. */
  publishDraft: async (
    app: string,
    version: number,
    /** The saved checks the person accepted, though they failed on live data or couldn't run. */
    acknowledge: readonly string[] = [],
  ): Promise<Published> =>
    run(
      "app.publish",
      { app, version, ...(acknowledge.length === 0 ? {} : { acknowledge }) },
      Published,
    ),
  /** Runs a custom app's saved checks on the draft version the person sees, then reads it again. */
  testDraft: async (app: string, version: number): Promise<DraftView> => {
    // The checks run one after another, and may wait for a browser like a file does.
    successful(await post("app.custom.test", { app, version }, undefined, FILE_TIMEOUT_MS));
    return run("app.draft.get", { app }, DraftView);
  },
  /** Discards the draft at the version the person saw. A draft that changed since is refused. */
  discardDraft: async (app: string, version: number): Promise<void> => {
    await run("app.discard", { app, version }, DiscardedApp);
  },
  /** Each published version, newest first. */
  appHistory: async (app: string): Promise<PublishedVersion[]> =>
    run("app.history", { app }, Type.Array(PublishedVersion)),
  /**
   * Puts an earlier version into the draft. `replacing` is the version of the draft whose changes
   * the person agreed to discard first. A draft that changed since is refused.
   */
  restoreVersion: async (app: string, commit: string, replacing?: number): Promise<DraftView> =>
    run(
      "app.restore_version",
      { app, commit, ...(replacing === undefined ? {} : { replace: true, version: replacing }) },
      DraftView,
    ),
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
  getHomeGreeting: async (): Promise<HomeGreeting> => run("home.greeting.get", {}, HomeGreeting),
  markHomeGreeting: async (): Promise<{ first: boolean }> =>
    run("home.greeting.mark", {}, Type.Object({ first: Type.Boolean() })),
  listHomeNews: async (): Promise<HomeNews> => run("home.news.list", {}, HomeNews),
  homeRecent: async (): Promise<RecentApp[]> =>
    run("app.recent", { hubs: true }, Type.Array(RecentApp)),
  /** The metrics on the person's Home, and the days their number tiles cover. */
  listHomeMetrics: async (): Promise<HomeMetrics> => run("home.metric.list", {}, HomeMetrics),
  /** One metric's number as its tile on Home shows it. */
  runHomeMetric,
  /** Reads every tile some person's Home shows into the Home mirror now. */
  refreshHome: async (): Promise<unknown> => run("home.mirror.refresh", {}, Type.Unknown()),
  /** Changes the metrics or the days on the person's own Home, or puts them back to the default. */
  setHome: async (
    change: HomeChange,
    expected?: Pick<HomeDesktop, "version" | "starterVersion">,
  ): Promise<HomeMetrics> =>
    run("home.set", { ...change, ...(expected ? { expected } : {}) }, HomeMetrics),
  /** The things to do in Dipper that the person's Home can offer them. */
  listHomeOffers: async (): Promise<HomeOffers> => run("home.offer.list", {}, HomeOffers),
  /** Marks one of those things done or hidden, or hides the list of first things. */
  markHomeThing: async (thing: string, state: "done" | "hidden"): Promise<HomeOffers> =>
    run("home.offer.mark", { thing, state }, HomeOffers),
  listTerms: async (): Promise<Term[]> => run("term.list", {}, Type.Array(Term)),
  /** The skills the person can run, by name, for the chat's / menu and search. */
  listSkills: async (): Promise<SkillSummary[]> => run("skill.list", {}, Type.Array(SkillSummary)),
  /** The events the person's groups allow that have a day in the range, by start day. */
  listEvents: async (range: EventRange): Promise<Event[]> =>
    run("event.list", range, Type.Array(Event)),
  theme: async (): Promise<ThemeResult> => run("theme.get", {}, ThemeResult),
  /** This month's AI model spend against the client's caps, by person for an admin. */
  usageStatus: async (): Promise<UsageStatus> => run("usage.status", {}, UsageStatus),
  /** The app and connector library versions running this workspace. */
  getStack: async (): Promise<StackInfo> => run("stack.get", {}, StackInfo),
  calendar: async (): Promise<CalendarResult> => run("calendar.get", {}, CalendarResult),
  runDataset,
  listSplitDimensions: async (
    app: string,
    dataset: string,
    draft?: boolean,
  ): Promise<SplitDimensionsResult> =>
    run("dataset.dimensions", { app, dataset, ...from(draft) }, SplitDimensionsResult),
  filters: async (app: string, draft?: boolean): Promise<FilterPicker> =>
    run("app.filters", { app, ...from(draft) }, FilterPicker),
  options: async (app: string, input: string, draft?: boolean): Promise<OptionsResult> =>
    run("input.options", { app, input, ...from(draft) }, OptionsResult),
  exportDataset: downloadCsv,
  exportApp: async (request: AppExport): Promise<ExportedFile> =>
    renderedFile("/api/commands/export.app", { method: "POST", ...jsonBody(request) }),
  ...stackCommands(run),
  ...inboxCommands(run),
  ...aiCommands(run),
};

export type Api = Readonly<typeof api>;

/**
 * The commands an app draws with. A view in a chat has no exports, so it shows no buttons. Without
 * listEvents, charts mark no events.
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
      | "listEvents"
      | "listGaps"
      | "listSplitDimensions"
      | "bundleComponent"
    > &
      AlertStartCommands
  > & {
    /** The underlying API when a draft wraps published reads on the same app page. */
    readonly datasetSource?: AppApi;
  };
