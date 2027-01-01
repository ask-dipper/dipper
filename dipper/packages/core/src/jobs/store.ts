// Where jobs and their log are kept, and a store that lasts as long as its process.
import { isOver, type Job, type JobStatus, type Line } from "./schema.ts";

/** What one save does: the job as it is now, and what happened. */
export interface Save {
  readonly put: Job;
  readonly line?: Line | undefined;
}

export interface Claim {
  /** Only what this process knows how to do. */
  readonly kinds: readonly string[];
  /** Whether it has room for quick jobs, and a place for a slow one. */
  readonly quick: boolean;
  readonly slow: boolean;
  /** This job alone, for a caller that waits for it. */
  readonly only?: string | undefined;
  readonly now: string;
  readonly holder: string;
  readonly lease: string;
}

/** Default and maximum count for JobStore.list. */
export const LIST_LIMIT = { usual: 50, most: 100 } as const;

export interface ListJobs {
  /** Only this person's. Omit for admins. */
  readonly of?: string | undefined;
  readonly status?: JobStatus | "active" | undefined;
  readonly kind?: string | undefined;
  readonly query?: string | undefined;
  readonly limit?: number | undefined;
}

/** Which of an origin's jobs to look among. */
interface Newest {
  /** Only jobs that ended after this. */
  readonly endedAfter: string;
  /** Only jobs whose result has all of this in it. */
  readonly result: Readonly<Record<string, unknown>>;
}

export interface JobStore {
  /** Adds a job and its first line. False, adding neither, when the id is already there. */
  readonly add: (job: Job, line: Line) => Promise<boolean>;
  readonly read: (id: string) => Promise<Job | undefined>;
  /** What happened to a job, oldest first. */
  readonly lines: (id: string) => Promise<readonly Line[]>;
  /**
   * Takes the job that has been due longest, or one whose process went quiet, which counts as an
   * attempt. No two callers get the same one.
   */
  readonly claim: (claim: Claim) => Promise<Job | undefined>;
  /** Keeps a claim for longer, while its process still has it. */
  readonly renew: (id: string, holder: string, lease: string) => Promise<void>;
  /**
   * Reads a job and saves what `work` makes of it, with nobody else changing it meanwhile. False,
   * having saved nothing, when `work` gives undefined or there is no such job.
   */
  readonly change: (id: string, work: (job: Job) => Save | undefined) => Promise<boolean>;
  /** The jobs that came from something and aren't over, oldest first. */
  readonly open: (origin: string) => Promise<readonly Job[]>;
  /** The newest jobs that came from each of these, newest first. */
  readonly newest: (
    origins: readonly string[],
    each: number,
    which?: Newest,
  ) => Promise<readonly Job[]>;
  /** Jobs matching optional filters, most recently updated first. */
  readonly list: (which?: ListJobs) => Promise<readonly Job[]>;
  /** One number of what each job came to, or of its progress so far, added up by origin. */
  readonly total: (
    origins: readonly string[],
    field: string,
  ) => Promise<ReadonlyMap<string, number>>;
  /**
   * Keeps the jobs of someone who left under another name. Their log stays as it is, since it is
   * read only through its job.
   */
  readonly retirePerson: (person: string, former: string) => Promise<void>;
  /** Clears the words and data of what came from something a person deleted. */
  readonly clear: (origin: string) => Promise<void>;
  /** The same for jobs of these kinds that have this text anywhere in them. */
  readonly clearContaining: (text: string, kinds: readonly string[]) => Promise<void>;
  /** Deletes jobs, or one kind's, that ended before this. Their log stays. Gives how many. */
  readonly forget: (before: string, kind?: string) => Promise<number>;
}

/**
 * The text as a job's JSON has it: escaped once, or twice where it is in JSON kept as text, as a
 * chat call's input is.
 */
export function asStored(text: string): string[] {
  const escaped = (each: string): string => JSON.stringify(each).slice(1, -1);
  const once = escaped(text);
  return [once, escaped(once)];
}

type Kept = Map<string, Job>;

const mayTake = (job: Job, { now }: Claim): boolean =>
  job.status === "queued"
    ? job.due !== null && job.due <= now
    : job.status === "running" && job.lease !== null && job.lease < now;

const fits = ({ id, kind, slow }: Job, claim: Claim): boolean =>
  (claim.only === undefined || id === claim.only) &&
  claim.kinds.includes(kind) &&
  (slow ? claim.slow : claim.quick);

function take(jobs: Kept, claim: Claim): Job | undefined {
  const [next] = [...jobs.values()]
    .filter((job) => fits(job, claim) && mayTake(job, claim))
    .toSorted((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
  if (next === undefined) {
    return undefined;
  }
  const { holder, lease, now } = claim;
  const attempts = next.attempts + (next.status === "running" ? 1 : 0);
  const taken: Job = { ...next, status: "running", attempts, holder, lease, updated: now };
  jobs.set(next.id, taken);
  return structuredClone(taken);
}

function matchesStatus(job: Job, wanted: ListJobs["status"]): boolean {
  if (wanted === undefined) {
    return true;
  }
  return wanted === "active" ? !isOver(job) : job.status === wanted;
}

const matchesList = (job: Job, { of, status, kind, query }: ListJobs): boolean =>
  (of === undefined || job.person === of) &&
  matchesStatus(job, status) &&
  (kind === undefined || job.kind === kind) &&
  job.kind.toLowerCase().includes(query?.trim().toLowerCase() ?? "");

/** A number that a job's result or progress has under this name. */
function numberIn(value: unknown, field: string): number | undefined {
  const found: unknown =
    typeof value === "object" && value !== null ? Reflect.get(value, field) : undefined;
  return typeof found === "number" ? found : undefined;
}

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

const matchesNewest = ({ ended, result }: Job, which: Newest | undefined): boolean =>
  which === undefined ||
  (ended !== null && ended > which.endedAfter && holds(result, which.result));

type History = Pick<JobStore, "open" | "newest" | "list" | "total">;

function historyOf(jobs: Kept): History {
  const from = (origin: string): Job[] =>
    structuredClone([...jobs.values()].filter((job) => job.origin === origin));
  const newestOf = (origin: string, which: Newest | undefined): Job[] =>
    from(origin)
      .filter((job) => matchesNewest(job, which))
      .toReversed()
      .toSorted((a, b) => b.created.localeCompare(a.created));
  return {
    open: async (origin) => Promise.resolve(from(origin).filter((job) => !isOver(job))),
    newest: async (origins, each, which) =>
      Promise.resolve(origins.flatMap((origin) => newestOf(origin, which).slice(0, each))),
    list: async (which = {}) =>
      Promise.resolve(
        structuredClone([...jobs.values()])
          .filter((job) => matchesList(job, which))
          .toReversed()
          .toSorted((a, b) => b.updated.localeCompare(a.updated))
          .slice(0, Math.min(which.limit ?? LIST_LIMIT.usual, LIST_LIMIT.most)),
      ),
    total: async (origins, field) => {
      const spent = ({ result, progress }: Job): number =>
        numberIn(result, field) ?? numberIn(progress, field) ?? 0;
      const sum = (origin: string): number =>
        from(origin).reduce((total, job) => total + spent(job), 0);
      return Promise.resolve(new Map(origins.map((origin) => [origin, sum(origin)])));
    },
  };
}

function clearingOf(jobs: Kept, log: Line[]): Pick<JobStore, "clear" | "clearContaining"> {
  const blank = (which: (job: Job) => boolean): ReadonlySet<string> => {
    const cleared = [...jobs.values()].filter(which);
    for (const job of cleared) {
      jobs.set(job.id, { ...job, input: null, progress: null, result: null, error: null });
    }
    return new Set(cleared.map(({ id }) => id));
  };
  const clearLog = (which: (line: Line) => boolean): void => {
    for (const [i, line] of log.entries()) {
      log[i] = which(line) ? { ...line, error: null } : line;
    }
  };
  return {
    clear: async (origin) => {
      blank((job) => job.origin === origin);
      clearLog((line) => line.origin === origin);
      return Promise.resolve();
    },
    clearContaining: async (text, kinds) => {
      const stored = asStored(text);
      const ids = blank(({ kind, input, progress, result }) => {
        const words = JSON.stringify([input, progress, result]);
        return kinds.includes(kind) && stored.some((each) => words.includes(each));
      });
      clearLog(({ run }) => ids.has(run));
      return Promise.resolve();
    },
  };
}

/** Jobs kept in memory, for a server with no database, and for tests. */
export function memoryJobs(): JobStore {
  const jobs: Kept = new Map();
  const log: Line[] = [];
  return {
    add: async (job, line) => {
      const added = !jobs.has(job.id);
      if (added) {
        jobs.set(job.id, structuredClone(job));
        log.push(line);
      }
      return Promise.resolve(added);
    },
    read: async (id) => Promise.resolve(structuredClone(jobs.get(id))),
    lines: async (id) => Promise.resolve(log.filter(({ run }) => run === id)),
    claim: async (claim) => Promise.resolve(take(jobs, claim)),
    renew: async (id, holder, lease) => {
      const job = jobs.get(id);
      if (job?.holder === holder) {
        jobs.set(id, { ...job, lease });
      }
      return Promise.resolve();
    },
    change: async (id, work) => {
      const job = jobs.get(id);
      const saved = job === undefined ? undefined : work(structuredClone(job));
      if (saved !== undefined) {
        jobs.set(id, structuredClone(saved.put));
        log.push(...(saved.line === undefined ? [] : [saved.line]));
      }
      return Promise.resolve(saved !== undefined);
    },
    ...historyOf(jobs),
    ...clearingOf(jobs, log),
    retirePerson: async (person, former) => {
      for (const job of [...jobs.values()].filter((each) => each.person === person)) {
        jobs.set(job.id, { ...job, person: former });
      }
      return Promise.resolve();
    },
    forget: async (before, kind) => {
      const old = [...jobs.values()].filter(
        (job) => (job.ended ?? before) < before && (kind === undefined || job.kind === kind),
      );
      for (const { id } of old) {
        jobs.delete(id);
      }
      return Promise.resolve(old.length);
    },
  };
}
