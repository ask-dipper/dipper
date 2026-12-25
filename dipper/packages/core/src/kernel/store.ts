// Where runs and their log are kept, and a store that lasts as long as its process.
import { isOver, NOTED, type Act, type Line, type Run, needsSomeone } from "./schema.ts";

/** What one save does: runs as they are now, runs to add, and what happened. */
export interface Save {
  readonly put?: readonly Run[];
  /** Skipped where the id is already there. */
  readonly add?: readonly Run[];
  readonly lines: readonly Line[];
}

/** Which other changes one is weighed against: its task's, and any under way to the same things. */
export interface Among {
  readonly task: string;
  readonly since: string;
  readonly once: string | null;
  readonly touches: readonly string[];
}

/** A change that happened or may have. */
export interface Acted {
  readonly task: string;
  readonly act: Act;
  readonly acted: string;
  /** Whether it is being made right now. */
  readonly now: boolean;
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
   * changing them meanwhile. False, having saved nothing, when `work` gives undefined. With
   * `among`, it is given those changes too, and no other of them begins until this is saved.
   */
  readonly change: (
    ids: readonly string[],
    work: (runs: ReadonlyMap<string, Run>, others: readonly Acted[]) => Save | undefined,
    among?: Among,
  ) => Promise<boolean>;
  /** The runs that came from something, such as a thread, oldest first. */
  readonly from: (origin: string) => Promise<readonly Run[]>;
  /** The newest runs that came from each of these, newest first, without the runs they started. */
  readonly newest: (origins: readonly string[], each: number) => Promise<readonly Run[]>;
  /** Runs that need someone (needsSomeone), newest first, 200 at most. */
  readonly needing: (which?: Needing) => Promise<readonly Run[]>;
  /** One number of what each run came to, or of what it has kept so far, added up by origin. */
  readonly total: (
    origins: readonly string[],
    field: string,
  ) => Promise<ReadonlyMap<string, number>>;
  /** Clears the words and data of what came from something a person deleted. */
  readonly clear: (origin: string) => Promise<void>;
  /**
   * Deletes runs, or one task's, that ended before this. Their log stays, and so does a change that
   * may happen only once, ever. Gives how many.
   */
  readonly forget: (before: string, task?: string) => Promise<number>;
}

const overlaps = (some: readonly string[], others: readonly string[]): boolean =>
  some.some((each) => others.includes(each));

/** Whether a change is one of those that another is weighed against. */
const isAmong = ({ task, since, once, touches }: Among, other: Acted): boolean =>
  (other.task === task && (other.acted > since || (once !== null && other.act.once === once))) ||
  (other.now && overlaps(other.act.touches, touches));

const actedOf = ({ task, act, acted, state, began }: Run): Acted[] =>
  act === null || acted === null ? [] : [{ task, act, acted, now: state === "running" && began }];

const isDue = (run: Run, { tasks, now, only }: Claim): boolean =>
  (run.state === "ready" || run.state === "waiting") &&
  run.due !== null &&
  run.due <= now &&
  (only === undefined || run.id === only) &&
  tasks.includes(run.task);

const BLANK = { input: null, memo: null, result: null, question: null, error: null } as const;

/** A line of the log without its words. */
const wordless = (line: Line): Line => ({
  ...line,
  ...{ shown: null, target: null, error: null },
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

function forget(runs: Kept, before: string, only?: string): number {
  const open = (id: string | null): boolean => {
    const parent = id === null ? undefined : runs.get(id);
    return parent !== undefined && !isOver(parent);
  };
  const old = [...runs.values()].filter(
    ({ ended, parent, task, act, acted }) =>
      ended !== null &&
      ended < before &&
      !open(parent) &&
      (only === undefined || task === only) &&
      (acted === null || (act?.once ?? null) === null),
  );
  for (const { id } of old) {
    runs.delete(id);
  }
  return old.length;
}

/** A number that a run's result or memo has under this name. */
const numberIn = (value: unknown, field: string): number | undefined => {
  const found: unknown =
    typeof value === "object" && value !== null ? Reflect.get(value, field) : undefined;
  return typeof found === "number" ? found : undefined;
};

type History = Pick<WorkStore, "from" | "newest" | "needing" | "total">;

function historyOf(runs: Kept, log: readonly Line[]): History {
  const from = (origin: string): Run[] =>
    structuredClone([...runs.values()].filter((run) => run.origin === origin));
  const tops = (origin: string): Run[] => from(origin).filter(({ parent }) => parent === null);
  return {
    from: async (origin) => Promise.resolve(from(origin)),
    newest: async (origins, each) =>
      Promise.resolve(
        origins.flatMap((origin) =>
          tops(origin)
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

/** The other changes these are to be weighed with. */
const othersIn = (runs: Kept, ids: readonly string[], among: Among | undefined): Acted[] =>
  among === undefined
    ? []
    : [...runs.values()]
        .filter(({ id }) => !ids.includes(id))
        .flatMap(actedOf)
        .filter((other) => isAmong(among, other));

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
    change: async (ids, work, among) => {
      const found = ids.flatMap((id) => structuredClone(runs.get(id)) ?? []);
      const made = work(new Map(found.map((run) => [run.id, run])), othersIn(runs, ids, among));
      if (made !== undefined) {
        save(made);
      }
      return Promise.resolve(made !== undefined);
    },
    ...historyOf(runs, log),
    clear: async (origin) => {
      for (const run of await some((each) => each.origin === origin)) {
        runs.set(run.id, { ...run, ...BLANK });
      }
      for (const [i, line] of log.entries()) {
        log[i] = line.origin === origin ? wordless(line) : line;
      }
    },
    forget: async (before, task) => Promise.resolve(forget(runs, before, task)),
  };
}
