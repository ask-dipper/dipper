// Where runs and their log are kept, and a store that lasts as long as its process.
import { isOver, NOTED, type Line, type Run, type RunState, needsSomeone } from "./schema.ts";

/** Plain text anywhere in a run, or one whole JSON string (also inside a serialized call). */
type Match = string | { readonly value: string };

/** What one save does: runs as they are now, runs to add, and what happened. */
export interface Save {
  readonly put?: readonly Run[];
  /** Skipped where the id is already there. */
  readonly add?: readonly Run[];
  readonly lines: readonly Line[];
}

interface Claim {
  /** Only what this process knows how to do. */
  readonly tasks: readonly string[];
  /** This run alone, for a caller that waits for it. */
  readonly only?: string;
  readonly now: string;
  readonly holder: string;
  readonly lease: string;
}

interface Needing {
  /** Only work that runs as this person, or that they asked for. */
  readonly of?: string | undefined;
  /** Only work that no admin has been told about. */
  readonly untold?: boolean | undefined;
}

/** How many runs that need someone are read at once. */
export const MOST_NEEDING = 200;

/** Default and maximum count for WorkStore.list. */
export const LIST_LIMIT = { usual: 50, most: 100 } as const;

export interface ListRuns {
  /** Only work that runs as this person, or that they asked for. Omit for admins. */
  readonly of?: string | undefined;
  readonly state?: RunState | "active" | undefined;
  readonly task?: string | undefined;
  readonly query?: string | undefined;
  readonly limit?: number | undefined;
}

/** Which of an origin's runs to look among. */
interface NewestRuns {
  /** Only runs that ended after this. */
  readonly endedAfter: string;
  /** Only runs whose result has all of this in it. */
  readonly result: Readonly<Record<string, unknown>>;
}

export interface WorkStore {
  /** Adds a run and its first lines. False when the id is already there. */
  readonly add: (run: Run, lines: readonly Line[]) => Promise<boolean>;
  readonly read: (id: string) => Promise<Run | undefined>;
  /** The runs it started, oldest first. */
  readonly children: (id: string) => Promise<readonly Run[]>;
  /** What happened to a run, oldest first. */
  readonly lines: (id: string) => Promise<readonly Line[]>;
  /** Takes the run that has been due longest. No two callers get the same one. */
  readonly claim: (claim: Claim) => Promise<Run | undefined>;
  /** The runs whose process went quiet. */
  readonly cut: (tasks: readonly string[], now: string) => Promise<readonly Run[]>;
  /** Keeps a claim for longer, while its process still has it. */
  readonly renew: (id: string, holder: string, lease: string) => Promise<void>;
  /**
   * Reads these runs and saves what `work` makes of them, all or nothing, with nobody else
   * changing them meanwhile. False, having saved nothing, when `work` gives undefined.
   */
  readonly change: (
    ids: readonly string[],
    work: (runs: ReadonlyMap<string, Run>) => Save | undefined,
  ) => Promise<boolean>;
  /** The runs that came from something, such as a thread, oldest first. */
  readonly from: (origin: string) => Promise<readonly Run[]>;
  /** The newest runs that came from each of these, newest first, without the runs they started. */
  readonly newest: (
    origins: readonly string[],
    each: number,
    which?: NewestRuns,
  ) => Promise<readonly Run[]>;
  /** Runs that need someone (needsSomeone), newest first, 200 at most. */
  readonly needing: (which?: Needing) => Promise<readonly Run[]>;
  /** Top-level runs matching optional filters, most recently updated first. */
  readonly list: (which?: ListRuns) => Promise<readonly Run[]>;
  /** One number of what each run came to, or of what it has kept so far, added up by origin. */
  readonly total: (
    origins: readonly string[],
    field: string,
  ) => Promise<ReadonlyMap<string, number>>;
  /**
   * Keeps the runs of someone who left, and those they asked for, under another name. Their log
   * stays as it is, since it is read only through its run.
   */
  readonly retirePerson: (person: string, former: string) => Promise<void>;
  /** Clears the words and data of what came from something a person deleted. */
  readonly clear: (origin: string) => Promise<void>;
  /**
   * Clears the words and data of matching runs and their log text. With `finishedOf`,
   * only that person's, and only once neither the run nor the one that started it still needs them.
   */
  readonly clearContaining: (
    words: Match,
    tasks: readonly string[],
    finishedOf?: string,
  ) => Promise<void>;
  /** Deletes runs, or one task's, that ended before this. Their log stays. Gives how many. */
  readonly forget: (before: string, task?: string) => Promise<number>;
}

const isDue = (run: Run, { tasks, now, only }: Claim): boolean =>
  (run.state === "ready" || run.state === "waiting") &&
  run.due !== null &&
  run.due <= now &&
  (only === undefined || run.id === only) &&
  tasks.includes(run.task);

/**
 * The words as a run's JSON has them: escaped once, or twice where the text is JSON itself, as a
 * chat call's input is.
 */
export function asStored(words: Match): string[] {
  const escaped = (text: string): string => JSON.stringify(text).slice(1, -1);
  const once = typeof words === "string" ? escaped(words) : JSON.stringify(words.value);
  return [once, escaped(once)];
}

const BLANK = {
  input: null,
  title: null,
  work: null,
  memo: null,
  result: null,
  question: null,
  error: null,
} as const;

/** A line of the log without its words. */
const wordless = (line: Line): Line => ({
  ...line,
  ...{ shown: null, target: null, error: null, body: null },
  because: NOTED.includes(line.what) ? null : line.because,
});

type Kept = Map<string, Run>;

function take(runs: Kept, claim: Claim): Run | undefined {
  const [next] = [...runs.values()]
    .filter((run) => isDue(run, claim))
    .toSorted((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
  if (next === undefined) {
    return undefined;
  }
  const { holder, lease } = claim;
  const run: Run = { ...next, state: "running", holder, lease, poked: false };
  runs.set(run.id, run);
  return structuredClone(run);
}

/** Whether a run is over, and so is the one that started it, which may still read its result. */
function settled(runs: Kept, { ended, parent: id }: Run): boolean {
  const parent = id === null ? undefined : runs.get(id);
  return ended !== null && (parent === undefined || isOver(parent));
}

function forget(runs: Kept, log: Line[], before: string, only?: string): number {
  const old = [...runs.values()].filter(
    (run) =>
      settled(runs, run) &&
      (run.ended ?? before) < before &&
      (only === undefined || run.task === only),
  );
  const gone = new Set(old.map(({ id }) => id));
  for (const id of gone) {
    runs.delete(id);
  }
  for (const [i, line] of log.entries()) {
    if (gone.has(line.run) && line.body !== null) {
      log[i] = { ...line, body: null };
    }
  }
  return old.length;
}

const ACTIVE_STATES: ReadonlySet<RunState> = new Set(["ready", "running", "waiting"]);

function matchesState(actual: RunState, wanted: ListRuns["state"]): boolean {
  if (wanted === undefined) {
    return true;
  }
  return wanted === "active" ? ACTIVE_STATES.has(actual) : actual === wanted;
}

function matchesList(run: Run, which: ListRuns): boolean {
  if (run.parent !== null) {
    return false;
  }
  if (which.of !== undefined && ![run.person, run.askedBy].includes(which.of)) {
    return false;
  }
  if (!matchesState(run.state, which.state)) {
    return false;
  }
  if (which.task !== undefined && run.task !== which.task) {
    return false;
  }
  return matchesQuery(run, which.of, which.query);
}

function matchesQuery(run: Run, of: string | undefined, query: string | undefined): boolean {
  if (query === undefined || query.trim() === "") {
    return true;
  }
  const needle = query.trim().toLowerCase();
  const mine = of !== undefined && run.person === of;
  const fields = [run.task, run.title ?? "", ...(mine ? [run.work?.summary ?? ""] : [])];
  return fields.some((field) => field.toLowerCase().includes(needle));
}

/** A number that a run's result or memo has under this name. */
const numberIn = (value: unknown, field: string): number | undefined => {
  const found: unknown =
    typeof value === "object" && value !== null ? Reflect.get(value, field) : undefined;
  return typeof found === "number" ? found : undefined;
};

/** Whether the value has all of `part` in it, as Postgres's @> says for objects. */
function holds(value: unknown, part: unknown): boolean {
  if (typeof part !== "object" || part === null) {
    return value === part;
  }
  return (
    typeof value === "object" &&
    value !== null &&
    Object.entries(part).every(([key, each]) => holds(Reflect.get(value, key), each))
  );
}

const matchesNewest = ({ ended, result }: Run, which: NewestRuns | undefined): boolean =>
  which === undefined ||
  (ended !== null && ended > which.endedAfter && holds(result, which.result));

type History = Pick<WorkStore, "from" | "newest" | "needing" | "list" | "total">;

const retireIn =
  (runs: Kept): WorkStore["retirePerson"] =>
  async (person, former) => {
    const nameOf = (name: string): string => (name === person ? former : name);
    for (const run of [...runs.values()]) {
      runs.set(run.id, { ...run, person: nameOf(run.person), askedBy: nameOf(run.askedBy) });
    }
    return Promise.resolve();
  };

function historyOf(runs: Kept, log: readonly Line[]): History {
  const from = (origin: string): Run[] =>
    structuredClone([...runs.values()].filter((run) => run.origin === origin));
  const tops = (origin: string): Run[] => from(origin).filter(({ parent }) => parent === null);
  return {
    from: async (origin) => Promise.resolve(from(origin)),
    newest: async (origins, each, which) =>
      Promise.resolve(
        origins.flatMap((origin) =>
          tops(origin)
            .filter((run) => matchesNewest(run, which))
            .toReversed()
            .toSorted((a, b) => b.created.localeCompare(a.created))
            .slice(0, each),
        ),
      ),
    needing: async ({ of, untold = false } = {}) =>
      Promise.resolve(
        structuredClone([...runs.values()])
          .filter(needsSomeone)
          .filter(({ person, askedBy }) => of === undefined || [person, askedBy].includes(of))
          .filter(
            ({ id }) => !untold || !log.some(({ run, what }) => run === id && what === "told"),
          )
          .toReversed()
          .slice(0, MOST_NEEDING),
      ),
    list: async (which = {}) => {
      const limit = Math.min(which.limit ?? LIST_LIMIT.usual, LIST_LIMIT.most);
      return Promise.resolve(
        structuredClone([...runs.values()])
          .filter((run) => matchesList(run, which))
          .toReversed()
          .toSorted((a, b) => b.updated.localeCompare(a.updated))
          .slice(0, limit),
      );
    },
    total: async (origins, field) =>
      Promise.resolve(
        new Map(
          origins.map((origin) => [
            origin,
            tops(origin).reduce(
              (sum, { result, memo }) =>
                sum + (numberIn(result, field) ?? numberIn(memo, field) ?? 0),
              0,
            ),
          ]),
        ),
      ),
  };
}

function clearMatchingRuns(
  runs: Kept,
  log: Line[],
  words: Match,
  tasks: readonly string[],
  finishedOf?: string,
): void {
  const stored = asStored(words);
  const has = (value: unknown): boolean => {
    const text = JSON.stringify(value ?? null);
    return stored.some((each) => text.includes(each));
  };
  const mayClear = (run: Run): boolean =>
    finishedOf === undefined || (run.person === finishedOf && settled(runs, run));
  const found = [...runs.values()].filter(
    (run) =>
      tasks.includes(run.task) &&
      mayClear(run) &&
      (has(run.input) || has(run.title) || has(run.work) || has(run.result) || has(run.memo)),
  );
  if (found.length === 0) {
    return;
  }
  const cleared = new Set(found.map(({ id }) => id));
  for (const run of found) {
    runs.set(run.id, { ...run, ...BLANK });
  }
  for (const [i, line] of log.entries()) {
    if (cleared.has(line.run)) {
      log[i] = wordless(line);
    }
  }
}

/** Runs kept in memory, for a server with no database, and for tests. */
export function memoryWork(): WorkStore {
  const runs: Kept = new Map();
  const log: Line[] = [];
  const save = ({ put = [], add = [], lines }: Save): void => {
    for (const run of [...put, ...add.filter(({ id }) => !runs.has(id))]) {
      runs.set(run.id, structuredClone(run));
    }
    log.push(...lines);
  };
  const some = async (which: (run: Run) => boolean): Promise<Run[]> =>
    Promise.resolve(structuredClone([...runs.values()].filter(which)));
  return {
    add: async (run, lines) => {
      const added = !runs.has(run.id);
      if (added) {
        save({ add: [run], lines });
      }
      return Promise.resolve(added);
    },
    read: async (id) => Promise.resolve(structuredClone(runs.get(id))),
    children: async (id) => some(({ parent }) => parent === id),
    lines: async (id) => Promise.resolve(log.filter(({ run }) => run === id)),
    claim: async (claim) => Promise.resolve(take(runs, claim)),
    cut: async (tasks, now) =>
      some(
        ({ state, lease, task }) =>
          state === "running" && lease !== null && lease < now && tasks.includes(task),
      ),
    renew: async (id, holder, lease) => {
      const run = runs.get(id);
      if (run?.holder === holder) {
        runs.set(id, { ...run, lease });
      }
      return Promise.resolve();
    },
    change: async (ids, work) => {
      const found = ids.flatMap((id) => structuredClone(runs.get(id)) ?? []);
      const made = work(new Map(found.map((run) => [run.id, run])));
      if (made !== undefined) {
        save(made);
      }
      return Promise.resolve(made !== undefined);
    },
    ...historyOf(runs, log),
    retirePerson: retireIn(runs),
    clear: async (origin) => {
      for (const run of await some((each) => each.origin === origin)) {
        runs.set(run.id, { ...run, ...BLANK });
      }
      for (const [i, line] of log.entries()) {
        log[i] = line.origin === origin ? wordless(line) : line;
      }
    },
    clearContaining: async (words, tasks, finishedOf) => {
      clearMatchingRuns(runs, log, words, tasks, finishedOf);
      return Promise.resolve();
    },
    forget: async (before, task) => Promise.resolve(forget(runs, log, before, task)),
  };
}
