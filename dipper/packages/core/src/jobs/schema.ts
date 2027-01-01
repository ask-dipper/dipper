// What Dipper keeps of one job (concept/work.md): its row says where it stands now, and its lines in
// the action log say what happened to it. Only the row is read to decide what to do next.
import Type, { type Static, type TSchema } from "typebox";

const OrNull = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const Text = OrNull(Type.String());

/** How a call came in. */
const Via = Type.Enum(["person", "agent", "clock"]);

/** Who is calling, and how. */
export interface Caller {
  readonly person: string;
  readonly via: Static<typeof Via>;
}

/**
 * Where a job stands. `unknown` is a change that was cut off, so it may or may not have happened.
 * It is never repeated by itself.
 */
export const JobStatus = Type.Enum(["queued", "running", "done", "failed", "unknown", "cancelled"]);
export type JobStatus = Static<typeof JobStatus>;

/** What Dipper does as jobs. The names are also what the action log calls them. */
export type JobKind =
  "command:function" | "command:routine.run" | "command:routine.task" | "command:routine.check";

export const FUNCTION_KIND: JobKind = "command:function";

export const Job = Type.Object({
  id: Type.String(),
  /** A JobKind, or the name of work Dipper no longer does. */
  kind: Type.String(),
  input: Type.Unknown(),
  /** Whose access it runs with. */
  person: Type.String(),
  /** What it came from, such as a routine. */
  origin: Text,
  status: JobStatus,
  /** When it may next be taken. Null once it is over. */
  due: Text,
  attempts: Type.Integer(),
  /** Whether it needs one of the places for slow work, so it never holds up quick work. */
  slow: Type.Boolean(),
  /** Set just before it may change something outside. Cut off after that, it can only be unknown. */
  changing: Type.Boolean(),
  /** The AI turn a routine waits for, or that a function needs a long place. */
  progress: Type.Unknown(),
  result: Type.Unknown(),
  error: Text,
  /** The attempt that has it, and until when, unless its process renews that. */
  holder: Text,
  lease: Text,
  created: Type.String(),
  updated: Type.String(),
  ended: Text,
});
export type Job = Static<typeof Job>;

const Happened = Type.Enum([
  "started",
  "began",
  "done",
  "failed",
  "unknown",
  "stopped",
  "retried",
  // Nothing adds these now. Lines from before still say them.
  "asked",
  "agreed",
  "declined",
  "settled",
  "stuck",
  "noted",
  "taken_over",
  "told",
]);
type Happened = Static<typeof Happened>;

/**
 * One thing that happened to a job. Lines are only ever added. They outlive the job's own row, so
 * each says what the job was and whose.
 */
export const Line = Type.Object({
  run: Type.String(),
  task: Type.String(),
  person: Type.String(),
  origin: Text,
  at: Type.String(),
  what: Happened,
  /** Who did it, or null when Dipper did by itself. */
  by: Text,
  via: Via,
  because: Text,
  /** Short words for how it went, with nobody's data in them. */
  outcome: Text,
  error: Text,
});
export type Line = Static<typeof Line>;

/** The id of the job that a key starts. */
export const jobId = (key: string): string => `r_${key}`;
/** The key that a job was started with. */
export const keyOf = (id: string): string => id.slice(jobId("").length);

export const isOver = ({ status }: Pick<Job, "status">): boolean =>
  status !== "queued" && status !== "running";

export interface NewJob extends Pick<Job, "id" | "input" | "person"> {
  readonly kind: JobKind;
  readonly origin?: string | undefined;
  readonly slow?: boolean | undefined;
}

export const newJob = ({ origin, slow = false, ...want }: NewJob, now: string): Job => ({
  ...want,
  ...{ origin: origin ?? null, status: "queued", due: now, attempts: 0, slow, changing: false },
  ...{ progress: null, result: null, error: null, holder: null, lease: null },
  ...{ created: now, updated: now, ended: null },
});

/** The job once it is over, one way or another. */
export const over = (
  job: Job,
  status: JobStatus,
  now: string,
  { result = null, error = null }: Partial<Pick<Job, "result" | "error">> = {},
): Job => ({
  ...job,
  ...{ status, result, error, due: null, holder: null, lease: null, changing: false },
  ...{ updated: now, ended: now },
});

/** The job let go of, to be taken again once it is due. */
export const queued = (job: Job, next: Pick<Job, "due"> & Partial<Job>): Job => ({
  ...job,
  ...{ status: "queued", holder: null, lease: null, changing: false },
  ...next,
});

type Detail = Partial<Pick<Line, "because" | "outcome" | "error">>;

/** What happened to a job. Without a caller, Dipper did it by itself. */
export const lineOf = (
  { id: run, kind: task, person, origin }: Job,
  what: Happened,
  at: string,
  { by, ...detail }: Detail & { readonly by?: Caller } = {},
): Line => ({
  ...{ run, task, person, origin, at, what, by: by?.person ?? null, via: by?.via ?? "clock" },
  ...{ because: null, outcome: null, error: null },
  ...detail,
});
