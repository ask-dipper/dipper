// What load.history, load.history.start, and load.history.cancel read and start
// (concept/data-stack.md#history): a load's past days, which of them are loaded, and the history
// loads that load the rest. Whoever builds a command's context hands one to commands, as with
// loads. A history load is a backfill of the load's job in Dagster (docs/dagster-conventions.md#history).
import Type, { type Static } from "typebox";
import { EndStatus, LoadRun } from "./run.ts";

/** A day of a load, as Dagster names it. */
export const Day = Type.String({
  pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  description: "A day as YYYY-MM-DD, in the client's reporting time zone.",
});

/** One history load of a load. */
export const HistoryLoad = Type.Object({
  id: Type.String({
    description: "The history load's id in Dagster, which load.history.cancel takes.",
  }),
  status: Type.Enum(["running", "canceling", ...EndStatus.enum], {
    description: "How it stands: running, canceling, succeeded, failed, or canceled.",
  }),
  from: Type.String({ description: "Its first day, as YYYY-MM-DD." }),
  to: Type.String({ description: "Its last day, as YYYY-MM-DD." }),
  days: Type.Integer({
    description: "How many days it loads. Days already loaded that it left out don't count.",
  }),
  loaded: Type.Integer({ description: "How many of its days a run has loaded." }),
  failed: Type.Integer({ description: "How many of its days a run failed to load." }),
  canceled: Type.Integer({ description: "How many of its days were canceled before they loaded." }),
  startedAt: Type.String({ description: "When it was started, as an ISO instant." }),
  endedAt: Type.Optional(Type.String({ description: "When it ended, as an ISO instant." })),
  startedBy: Type.Optional(
    Type.String({
      description: "The email of who started it in Dipper. Unset when it was started in Dagster.",
    }),
  ),
  cancelable: Type.Optional(
    Type.Literal(false, {
      description:
        "Set when the connected Dagster doesn't let Dipper stop it, so load.history.cancel is refused. Unset, it may.",
    }),
  ),
});

/** A span of days, oldest first. */
const Span = Type.Object({
  from: Type.String({ description: "The span's first day, as YYYY-MM-DD." }),
  to: Type.String({ description: "The span's last day, as YYYY-MM-DD." }),
});

/** What load.history returns. */
export const LoadHistory = Type.Object({
  load: Type.String({ description: "The load's name." }),
  title: Type.Optional(Type.String({ description: "The load's name for people." })),
  canAdopt: Type.Optional(
    Type.Literal(true, {
      description:
        "A Developer can record days copied into this load's raw tables from another pipeline, with load.history.adopt.preview.",
    }),
  ),
  canTrim: Type.Optional(
    Type.Literal(true, {
      description:
        "The Developer and this Dipper Connectors stack can preview a trim for this source.",
    }),
  ),
  trimBlocked: Type.Optional(Type.String({ description: "Why this load cannot be trimmed." })),
  trimPending: Type.Optional(
    Type.Literal(true, {
      description:
        "The cutoff was saved, but its deletion is not verified. Loads may be paused. Preview the same cutoff again to recover once any apply run has ended.",
    }),
  ),
  trimRun: Type.Optional(LoadRun),
  retainFrom: Type.Optional({
    ...Day,
    description: "The configured retention cutoff. Earlier days cannot be loaded.",
  }),
  canExtend: Type.Optional(
    Type.Boolean({
      description:
        "A Developer can move this load's configured history start earlier with load.history.extend.",
    }),
  ),
  days: Type.Optional(
    Type.Object(
      {
        first: Type.String({ description: "The load's first day, as YYYY-MM-DD." }),
        last: Type.String({
          description: "Its last day: today, in the client's reporting time zone.",
        }),
        perRun: Type.Integer({ description: "The most days one run of a history load loads." }),
        loaded: Type.Integer({
          description:
            "How many days are loaded: every table of the load that is kept by day has them.",
        }),
        missingDays: Type.Integer({ description: "How many days are not loaded." }),
        missing: Type.Array(Span, {
          description:
            "The spans of days not loaded, oldest first. At most 20: missingDays counts them all.",
        }),
      },
      {
        description:
          "The load's days and which of them are loaded. Unset for a load that reads its source whole each run, which has no past days to load.",
      },
    ),
  ),
  historyLoads: Type.Array(HistoryLoad, {
    description: "The load's history loads, newest first. At most 5.",
  }),
});

/** What load.history.preview returns. */
export const HistoryPreview = Type.Object(
  {
    load: Type.String({ description: "The load's name." }),
    ...Span.properties,
    suggested: {
      ...Span,
      description:
        "The range the form suggests, from the first gap (or first day) through the last day. The plan above uses the requested range.",
    },
    days: Type.Integer({ description: "How many days it would load." }),
    runs: Type.Integer({ description: "How many runs Dagster would make." }),
    perRun: Type.Integer({ description: "The most days one run loads." }),
    skipped: Type.Optional(
      Type.Integer({ description: "How many days are loaded already, and would be left out." }),
    ),
    again: Type.Optional(
      Type.Integer({ description: "With reload, how many loaded days would be loaded again." }),
    ),
    approximate: Type.Boolean({
      description:
        "true when days and runs are at least this many, since load.history doesn't list every missing span.",
    }),
    blockedBy: Type.Optional(
      Type.String({
        description:
          "The id of a history load of the same load that still runs. load.history.start is refused until it ends.",
      }),
    ),
  },
  { additionalProperties: false },
);

/** What load.history.start returns. */
export const HistoryStarted = Type.Object({
  historyLoad: Type.Optional({
    ...HistoryLoad,
    description:
      "The history load it started. Unset when every day asked for was loaded already, so nothing started: reload true loads them again.",
  }),
  alreadyLoaded: Type.Integer({
    description: "How many days asked for were loaded already, and left out. 0 with reload.",
  }),
  runs: Type.Integer({
    description: "How many runs Dagster will make. Each waits its turn, like any run.",
  }),
});

/** What load.history.cancel returns about the history load it stopped. */
export const HistoryCanceled = Type.Object({ historyLoad: HistoryLoad });

export type HistoryLoad = Static<typeof HistoryLoad>;

/** Whether a history load hasn't ended: it is running or canceling. */
export const historyGoing = <T extends Pick<HistoryLoad, "status">>(
  load: T | undefined,
): load is T & { readonly status: "running" | "canceling" } =>
  load?.status === "running" || load?.status === "canceling";
export type LoadHistory = Static<typeof LoadHistory>;
export type HistoryDays = NonNullable<LoadHistory["days"]>;
export type HistorySpan = Static<typeof Span>;
export type HistoryStarted = Static<typeof HistoryStarted>;

/** What starts one history load. */
export interface HistoryStart {
  /** The load's name. */
  readonly load: string;
  /** The first and last days to load, as YYYY-MM-DD. Unset, the load's first and last. */
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  /** True loads days already loaded again. False leaves them out. */
  readonly reload: boolean;
  /** Tags the history load and its runs carry in Dagster, such as who started it. */
  readonly tags: Readonly<Record<string, string>>;
}

/** Reads a load's past days and history loads, and starts and cancels history loads. */
export interface LoadHistories {
  /** The days and any active backfill, without reading all past runs. */
  readonly plan: (
    load: string,
    signal?: AbortSignal,
  ) => Promise<{
    readonly days?: HistoryDays;
    readonly blockedBy?: string;
  }>;
  readonly read: (load: string, signal?: AbortSignal) => Promise<LoadHistory>;
  /** Reads one history load by its id, or throws not_found when Dagster has no such backfill. */
  readonly get: (id: string, signal?: AbortSignal) => Promise<HistoryLoad>;
  /** Starts the days asked for, or none when they are all loaded and reload is false. */
  readonly start: (start: HistoryStart, signal?: AbortSignal) => Promise<HistoryStarted>;
  /**
   * Stops a history load: no new runs start, and the queued and running ones stop. Answers with
   * the history load as it then stands.
   */
  readonly cancel: (id: string, signal?: AbortSignal) => Promise<HistoryLoad>;
}
