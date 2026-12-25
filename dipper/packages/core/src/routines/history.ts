// What a routine's runs say of it. The kernel (work/) keeps the runs, and the routine's own table
// keeps none, so a run has one record however it goes.
import { Value } from "typebox/value";
import { isOver, type Run } from "../work/schema.ts";
import type { WorkStore } from "../work/store.ts";
import {
  RoutineMemo,
  RoutineResult,
  RoutineWork,
  type Routine,
  type RoutineRun,
  type StoredRoutine,
} from "./schema.ts";
import type { RoutineRunFilter, RoutineStore, RoutineTable } from "./store.ts";

/** Names a routine as what a run came from. */
export const originOf = (routine: string): string => `routine:${routine}`;

/** A run that is just starting says nothing yet, so a few more are read than are asked for. */
const STARTING = 5;
/** More times than an hourly routine is skipped in the 7 days that a run of it can wait. */
const WAITING = 200;
/** More than a year of runs, an hour apart. */
const ALL = 10_000;

/** What the run has kept while its turn goes on or waits, or undefined before that. */
export const memoOf = ({ memo }: Pick<Run, "memo">): RoutineMemo | undefined =>
  Value.Check(RoutineMemo, memo) ? memo : undefined;

/** The runs of these routines whose turn started and that aren't over, oldest first. */
export async function openRuns(
  work: WorkStore,
  routines: readonly Pick<StoredRoutine, "id">[],
): Promise<Run[]> {
  const origins = routines.map(({ id }) => originOf(id));
  const runs = await work.newest(origins, WAITING);
  return runs.filter((run) => !isOver(run) && memoOf(run) !== undefined).toReversed();
}

type Went = Omit<RoutineRun, "at">;

/** A run that ended without its task saying how. */
function cutShort({ state }: Run): Pick<Went, "outcome" | "error"> {
  return state === "stopped"
    ? { outcome: "skipped", error: "It was stopped." }
    : { outcome: "failed", error: "Dipper couldn't run it." };
}

function wentHow(run: Run): Went | undefined {
  if (run.state === "done") {
    return Value.Check(RoutineResult, run.result) ? run.result : undefined;
  }
  const memo = memoOf(run);
  const kept = {
    ...{ summary: null, conversation: memo?.conversation ?? null, costUsd: memo?.costUsd ?? null },
  };
  if (isOver(run)) {
    return { ...kept, ...cutShort(run) };
  }
  return memo?.waiting === true ? { ...kept, outcome: "waiting", error: null } : undefined;
}

/** A run as its owner reads it, or undefined while it starts or its turn goes on. */
function runOf(run: Run): RoutineRun | undefined {
  const went = wentHow(run);
  if (went === undefined || !Value.Check(RoutineWork, run.input)) {
    return undefined;
  }
  const { outcome, summary, error, conversation, costUsd } = went;
  return { at: run.input.at, outcome, summary, error, conversation, costUsd };
}

function matches(run: RoutineRun, { query = "", from, to }: RoutineRunFilter): boolean {
  const needle = query.toLowerCase();
  const at = Date.parse(run.at);
  return (
    (from === undefined || at >= Date.parse(from)) &&
    (to === undefined || at <= Date.parse(to)) &&
    [run.summary, run.error].some((text) => (text ?? "").toLowerCase().includes(needle))
  );
}

async function withHistory(
  work: WorkStore,
  routines: readonly StoredRoutine[],
): Promise<Routine[]> {
  const origins = routines.map(({ id }) => originOf(id));
  const [newest, spent] = await Promise.all([
    work.newest(origins, STARTING),
    work.total(origins, "costUsd"),
  ]);
  return routines.map((routine) => {
    const origin = originOf(routine.id);
    const last = newest
      .filter((run) => run.origin === origin)
      .flatMap((run) => runOf(run) ?? [])
      .at(0);
    return {
      ...routine,
      lastRun: last === undefined ? null : { at: last.at, outcome: last.outcome },
      spendUsd: spent.get(origin) ?? 0,
    };
  });
}

/** The routines, with what the kernel's runs say of each. */
export function withRuns(table: RoutineTable, work: WorkStore): RoutineStore {
  return {
    ...table,
    get: async (id) => {
      const routine = await table.get(id);
      return routine === undefined ? undefined : (await withHistory(work, [routine])).at(0);
    },
    list: async (filter) => withHistory(work, await table.list(filter)),
    runs: async (id, filter) => {
      const { query, from, to, limit } = filter;
      const filtered = [query, from, to].some((each) => each !== undefined);
      const runs = await work.newest([originOf(id)], filtered ? ALL : limit + STARTING);
      return runs
        .flatMap((run) => runOf(run) ?? [])
        .filter((run) => matches(run, filter))
        .slice(0, limit);
    },
    waiting: async (conversation) => {
      const runs = await openRuns(work, await table.list({ conversation }));
      return runs.some((run) => memoOf(run)?.waiting === true);
    },
  };
}
