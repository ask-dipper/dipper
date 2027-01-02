// An Api for tests and stories: each command fails unless the caller passes its own. Datasets can
// be put in each state a tile shows: loading, failed, restricted, empty, or loaded.
import type {
  App,
  AppCan,
  AppSummary,
  CalendarResult,
  DatasetResult,
  DraftView,
  HubSummary,
  LiveApp,
  ThemeResult,
} from "@dipper/core/browser";
import { api, ApiError, type Api } from "../../src/client/api.ts";
import type { DraftActions } from "../../src/client/drafts/use-draft.ts";

/** A theme that sets no colors. */
export const THEME: ThemeResult = { chart: { light: {}, dark: {} }, colors: {} };

/** Acme's calendar: weeks start on Monday, in New York. */
export const CALENDAR: CalendarResult = { weekStart: "monday", timezone: "America/New_York" };

const NOTHING: AppCan = {
  edit: false,
  comment: true,
  settings: false,
  setVisibility: false,
  setOwner: false,
  lock: false,
  archive: false,
  restore: false,
};

/** A row of app.list: a workspace app a viewer sees, unless `more` says otherwise. */
export function appSummary(id: string, title: string, more: Partial<AppSummary> = {}): AppSummary {
  return {
    id,
    title,
    kind: "dashboard",
    visibility: "workspace",
    groups: [],
    locked: false,
    components: [],
    createdAt: "2026-09-01T14:00:00.000Z",
    updatedAt: "2026-11-02T14:00:00.000Z",
    can: NOTHING,
    ...more,
  };
}

/** A row of hub.list as a viewer sees it, with no apps, unless `more` says otherwise. */
export function hubSummary(id: string, title: string, more: Partial<HubSummary> = {}): HubSummary {
  return {
    id,
    title,
    apps: [],
    filters: [],
    createdAt: "2026-09-01T14:00:00.000Z",
    updatedAt: "2026-11-02T14:00:00.000Z",
    can: { edit: false },
    ...more,
  };
}

/** An app as app.get returns it to a viewer, unless `can` says the person may do more. */
export function liveApp(app: App, can: Partial<AppCan> = {}): LiveApp {
  const { archived: _archived, ...live } = app;
  return { ...live, can: { ...NOTHING, ...can } };
}

/** An editor's draft of an app, with nothing changed, unless `more` says otherwise. */
export function draftView(app: App, more: Partial<DraftView> = {}): DraftView {
  return {
    id: app.id,
    version: 1,
    published: true,
    app,
    can: { ...NOTHING, edit: true },
    createdAt: "2026-11-10T14:00:00.000Z",
    createdBy: "omar@acme.com",
    updatedAt: "2026-11-10T14:00:00.000Z",
    changes: [
      { id: "c1", by: "omar@acme.com", at: "2026-11-10T14:00:00.000Z", summary: "rename the app" },
    ],
    changed: [],
    drift: false,
    problems: [],
    ...more,
  };
}

const ignore = (): void => undefined;

/** A draft's buttons that change nothing. */
export const DRAFT_ACTIONS: DraftActions = {
  busy: false,
  problem: undefined,
  undo: ignore,
  undoLast: ignore,
  edit: async () => Promise.resolve(),
  publish: ignore,
  runChecks: ignore,
  discard: ignore,
};

const unexpected = new Map(
  Object.keys(api).map((name) => [
    name,
    async () => Promise.reject(new Error(`Unexpected command: ${name}`)),
  ]),
);

export function fakeApi(commands: Partial<Api>): Api {
  const replies = {
    // A workspace has no hubs, cleanup items, or app draft, and no Dagster by default.
    listHubs: async () => Promise.resolve([]),
    listModelCleanup: async () => Promise.resolve([]),
    // Home and Help have no steps and nothing new unless a test or a story names some.
    getHomeSteps: async () => Promise.resolve({ news: [] }),
    getDraft: failing("The app has no draft.", "not_found"),
    runHistory: failing("Loads aren't set up here. Set DIPPER_DAGSTER_URL.", "not_set_up"),
    ...commands,
  } satisfies Partial<Api>;
  return new Proxy(
    { ...api },
    {
      get(_target, key): unknown {
        if (Object.hasOwn(replies, key)) {
          return Reflect.get(replies, key);
        }
        return typeof key === "string" ? unexpected.get(key) : undefined;
      },
    },
  );
}

/** A command that never answers, so whatever reads it stays loading. */
export const never = async (): Promise<never> => new Promise<never>(() => undefined);

/** A command that fails with one of Dipper's own messages, and a code such as not_found. */
export const failing = (message: string, code?: string) => async (): Promise<never> =>
  Promise.reject(new ApiError(message, { code }));

const FAILED_MESSAGE = "Cube didn't answer within 2 minutes.";
const RESTRICTED_MESSAGE = "You can't query orders.cogs. It is hidden from your groups.";

/** A result with these columns and no rows. */
function emptyResult(columns: DatasetResult["columns"] = []): DatasetResult {
  return {
    columns,
    current: { dates: null, rows: [], truncated: false },
    comparison: null,
    note: null,
  };
}

/** The state a fake dataset is in: one of the names, or the result it loads. */
export type FakeDataset = "loading" | "failed" | "restricted" | "empty" | DatasetResult;

const answers: Record<string, () => Promise<DatasetResult>> = {
  loading: never,
  failed: failing(FAILED_MESSAGE, "upstream"),
  restricted: failing(RESTRICTED_MESSAGE, "restricted"),
  empty: async () => Promise.resolve(emptyResult()),
};

/** A dataset.run that answers each named dataset from its state, read anew on every run. */
export function fakeDatasets(states: Readonly<Record<string, FakeDataset>>): Api["runDataset"] {
  return async (_app, dataset) => {
    const state = states[dataset];
    if (state === undefined) {
      throw new Error(`The test set no state for dataset ${dataset}.`);
    }
    return typeof state === "string" ? (answers[state] ?? never)() : state;
  };
}
