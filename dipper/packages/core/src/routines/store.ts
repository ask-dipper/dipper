// Where routines and their runs live (concept/routines.md): in the stack's Postgres (sql.ts),
// or in memory where there is no database.
import type { InboxStore, LatestNotice } from "../inbox/store.ts";
import { isoInstant, memoryItemStore } from "../schedule/store.ts";
import type {
  Routine,
  RoutineGrant,
  RoutineRun,
  RoutineContinuation,
  WaitingRoutine,
} from "./schema.ts";

/** A routine as stored. Its newest run and total spend come from its runs. */
export type StoredRoutine = Omit<Routine, "lastRun" | "spendUsd">;

/** A routine's new state, and when it changed. */
type RoutineStateChange = Pick<StoredRoutine, "state" | "pausedReason" | "updatedAt">;

/** The owner's editable content and timing, independent of the run's conversation and state. */
export type RoutineSettings = Pick<
  StoredRoutine,
  | "name"
  | "senders"
  | "schedule"
  | "runAt"
  | "prompt"
  | "skill"
  | "skillInputs"
  | "delivery"
  | "updatedAt"
>;

/** The words of a routine that can name a metric. */
type RoutineText = Pick<StoredRoutine, "prompt" | "skillInputs">;

/** Give an edit a new revision even if two changes happened within one clock tick. */
export function nextRoutineRevision(previous: string, at: Date): string {
  return new Date(Math.max(new Date(previous).getTime() + 1, at.getTime())).toISOString();
}

interface RoutineFilter {
  readonly owner?: string | undefined;
  readonly conversation?: string | undefined;
}

interface RoutineRunFilter {
  readonly limit: number;
  readonly query?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/** Owners are emails in lowercase, and times are ISO 8601 instants. */
export interface RoutineStore {
  readonly inbox?: InboxStore;
  readonly create: (routine: StoredRoutine) => Promise<void>;
  readonly get: (id: string) => Promise<Routine | undefined>;
  /** Routines matching the optional owner and conversation filters, ordered by creation time. */
  readonly list: (filter?: RoutineFilter) => Promise<Routine[]>;
  /** Writes editable settings only if the caller's snapshot of the routine is still current. */
  readonly setSettings: (id: string, settings: RoutineSettings, prev: string) => Promise<boolean>;
  /**
   * Swaps a renamed metric's name into the text, only while it still matches `previous`. Leaves
   * `updatedAt` alone, since a run due before it would never start.
   */
  readonly setText: (id: string, text: RoutineText, previous: RoutineText) => Promise<boolean>;
  /** Replaces the grant list only if the previous list still matches. */
  readonly setGrants: (
    id: string,
    grants: StoredRoutine["grants"],
    previous: readonly RoutineGrant[],
    at: string,
  ) => Promise<boolean>;
  /**
   * Sets only the routine's state when `updatedAt` still matches `prev`, preserving concurrent
   * edits made by its owner. Resolves with whether it updated.
   */
  readonly setState: (id: string, change: RoutineStateChange, prev: string) => Promise<boolean>;
  /** Links a one-off routine's newly created conversation without bumping `updatedAt`. */
  readonly setConversation: (id: string, conversation: string) => Promise<void>;
  /** Removes the routine and its runs, if present. */
  readonly remove: (id: string) => Promise<void>;
  /** Inserts a run, advances its open question or finishes its waiting row. Duplicate outcomes do nothing. */
  readonly addRun: (
    id: string,
    run: RoutineRun,
    requestId?: string,
    continuation?: RoutineContinuation,
  ) => Promise<boolean>;
  readonly waiting: (conversation: string) => Promise<WaitingRoutine[]>;
  /** Runs for a routine, newest first, optionally filtered by keyword and inclusive date bounds. */
  readonly runs: (id: string, filter: RoutineRunFilter) => Promise<RoutineRun[]>;
  /** Deletes runs strictly older than the given instant. */
  readonly forgetRuns: (before: string) => Promise<number>;
}

function copyRoutine(routine: StoredRoutine): StoredRoutine {
  return {
    ...routine,
    runAt: routine.runAt === null ? null : isoInstant(routine.runAt),
    ...(routine.senders ? { senders: [...routine.senders] } : {}),
    skillInputs: { ...routine.skillInputs },
    grants: routine.grants.map((grant) => ({ ...grant })),
    createdAt: isoInstant(routine.createdAt),
    updatedAt: isoInstant(routine.updatedAt),
  };
}

function inDateWindow(at: string, from: string | undefined, to: string | undefined): boolean {
  const afterFrom = from === undefined || at >= isoInstant(from);
  const beforeTo = to === undefined || at <= isoInstant(to);
  return afterFrom && beforeTo;
}

function matchesQuery(run: RoutineRun, needle: string | undefined): boolean {
  if (needle === undefined || needle === "") {
    return true;
  }
  const summary = run.summary?.toLowerCase() ?? "";
  const error = run.error?.toLowerCase() ?? "";
  return summary.includes(needle) || error.includes(needle);
}

function matchesRun(run: RoutineRun, filter: RoutineRunFilter): boolean {
  return (
    inDateWindow(run.at, filter.from, filter.to) && matchesQuery(run, filter.query?.toLowerCase())
  );
}

function sortedRuns(entries: readonly RoutineRun[]): RoutineRun[] {
  return entries
    .map((run, order) => ({ run, order }))
    .toSorted((a, b) => b.run.at.localeCompare(a.run.at) || b.order - a.order)
    .map(({ run }) => run);
}

interface StoredRun {
  readonly run: RoutineRun;
  readonly requestId: string | undefined;
  readonly continuation: RoutineContinuation | undefined;
}

interface MemoryRoutines extends RoutineStore {
  readonly latestNotice: (id: string) => LatestNotice | undefined;
}

type RunMethods = Pick<
  MemoryRoutines,
  "waiting" | "addRun" | "runs" | "forgetRuns" | "latestNotice"
>;

function hasNotice({ run, continuation }: StoredRun): boolean {
  return (
    run.outcome !== "skipped" &&
    run.outcome !== "quiet" &&
    (run.outcome !== "waiting" || continuation?.questionId !== undefined)
  );
}

function latestNotice(runs: StoredRun[]): LatestNotice | undefined {
  // On equal timestamps, the last inserted row wins, as in Postgres.
  let latest: StoredRun | undefined;
  for (const row of runs) {
    if (!hasNotice(row)) {
      continue;
    }
    if (!latest || row.run.at >= latest.run.at) {
      latest = row;
    }
  }
  return (
    latest && {
      requestId: latest.requestId ?? null,
      waiting: latest.run.outcome === "waiting",
      questionId: latest.continuation?.questionId ?? null,
    }
  );
}

function mayRecord(existing: StoredRun | undefined, run: RoutineRun, next?: RoutineContinuation) {
  if (!existing) {
    return true;
  }
  const another = next?.questionId !== existing.continuation?.questionId;
  return existing.run.outcome === "waiting" && (run.outcome !== "waiting" || another);
}

function memoryRoutineRuns(
  runLog: Map<string, StoredRun[]>,
  hasRoutine: (id: string) => boolean,
): RunMethods {
  return {
    latestNotice: (id) => latestNotice(runLog.get(id) ?? []),
    addRun: async (id, run, requestId, continuation) => {
      const list = runLog.get(id) ?? [];
      const existing =
        requestId === undefined ? undefined : list.find((row) => row.requestId === requestId);
      if (!hasRoutine(id) || !mayRecord(existing, run, continuation)) {
        return Promise.resolve(false);
      }
      const row = {
        run: { ...run, at: existing?.run.at ?? isoInstant(run.at) },
        requestId,
        continuation,
      };
      runLog.set(
        id,
        existing === undefined
          ? [...list, row]
          : list.map((item) => (item === existing ? row : item)),
      );
      return Promise.resolve(true);
    },
    waiting: async (conversation) =>
      Promise.resolve(
        [...runLog].flatMap(([routineId, list]) =>
          list.flatMap(({ run, requestId, continuation }) =>
            run.conversation === conversation &&
            run.outcome === "waiting" &&
            requestId !== undefined &&
            continuation !== undefined
              ? [{ routineId, requestId, at: run.at, continuation }]
              : [],
          ),
        ),
      ),
    runs: async (id, filter) =>
      Promise.resolve(
        sortedRuns((runLog.get(id) ?? []).map(({ run }) => run))
          .filter((run) => matchesRun(run, filter))
          .slice(0, filter.limit),
      ),
    forgetRuns: async (before) => {
      const cutoff = isoInstant(before);
      let forgotten = 0;
      for (const [id, list] of runLog) {
        const kept = list.filter(({ run }) => run.at >= cutoff);
        forgotten += list.length - kept.length;
        runLog.set(id, kept);
      }
      return Promise.resolve(forgotten);
    },
  };
}

function matchesFilter(routine: StoredRoutine, filter: RoutineFilter | undefined): boolean {
  return (
    (filter?.owner === undefined || routine.owner === filter.owner) &&
    (filter?.conversation === undefined || routine.conversation === filter.conversation)
  );
}

function hydrateRoutine(routine: StoredRoutine, runs: StoredRun[]): Routine {
  const entries = runs.map(({ run }) => run);
  const newest = sortedRuns(entries)[0];
  const spendUsd = entries.reduce((sum, { costUsd }) => sum + (costUsd ?? 0), 0);
  return {
    ...copyRoutine(routine),
    lastRun: newest === undefined ? null : { at: newest.at, outcome: newest.outcome },
    spendUsd,
  };
}

/** Routines in memory. They last as long as the process. */
export function memoryRoutines(
  keepSenders?: (id: string, senders: readonly string[]) => void,
): MemoryRoutines {
  const routines = new Map<string, StoredRoutine>();
  const runLog = new Map<string, StoredRun[]>();
  const { listMatching, ...crud } = memoryItemStore<
    StoredRoutine,
    Routine,
    RoutineStateChange | RoutineSettings
  >(routines, {
    normalize: copyRoutine,
    hydrate: (routine) => hydrateRoutine(routine, runLog.get(routine.id) ?? []),
    onRemove: (id) => {
      runLog.delete(id);
      keepSenders?.(id, []);
    },
  });
  return {
    ...crud,
    list: async (filter) => listMatching((each) => matchesFilter(each, filter)),
    setSettings: async (id, settings, prev) => {
      const changed = await crud.setState(id, settings, prev);
      if (changed) {
        keepSenders?.(id, settings.senders ?? []);
      }
      return changed;
    },
    ...memoryRoutineEdits(routines),
    ...memoryRoutineRuns(runLog, (id) => routines.has(id)),
  };
}

type EditMethods = Pick<RoutineStore, "setGrants" | "setText" | "setConversation">;

function memoryRoutineEdits(routines: Map<string, StoredRoutine>): EditMethods {
  return {
    setGrants: async (id, grants, previous, at) => {
      const existing = routines.get(id);
      if (existing === undefined || JSON.stringify(existing.grants) !== JSON.stringify(previous)) {
        return Promise.resolve(false);
      }
      routines.set(
        id,
        copyRoutine({
          ...existing,
          grants,
          updatedAt: nextRoutineRevision(existing.updatedAt, new Date(at)),
        }),
      );
      return Promise.resolve(true);
    },
    setText: async (id, { prompt, skillInputs }, previous) => {
      const existing = routines.get(id);
      if (
        existing?.prompt !== previous.prompt ||
        JSON.stringify(existing.skillInputs) !== JSON.stringify(previous.skillInputs)
      ) {
        return Promise.resolve(false);
      }
      routines.set(id, copyRoutine({ ...existing, prompt, skillInputs }));
      return Promise.resolve(true);
    },
    setConversation: async (id, conversation) => {
      const existing = routines.get(id);
      if (existing !== undefined) {
        routines.set(id, { ...existing, conversation });
      }
      return Promise.resolve();
    },
  };
}
