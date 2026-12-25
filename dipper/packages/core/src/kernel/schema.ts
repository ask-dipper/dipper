// What the kernel keeps of one piece of work (concept/work.md): a run says where it stands now, and
// its log says what happened to it. Only the run is read to decide what to do next.
import Type, { type Static, type TSchema } from "typebox";

const OrNull = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const Text = OrNull(Type.String());

/** How a call came in. Only a person can say yes: an agent or the clock never can. */
export const Via = Type.Enum(["person", "agent", "clock"]);
export type Via = Static<typeof Via>;

/**
 * Where a run stands. `unknown` is a change that was cut off, so it may or may not have happened.
 * It is never repeated by itself.
 */
export const RunState = Type.Enum([
  "ready",
  "running",
  "waiting",
  "done",
  "failed",
  "unknown",
  "stopped",
]);
export type RunState = Static<typeof RunState>;

export const Question = Type.Object({
  words: Type.String({ description: "What it would do, as its person is shown it." }),
  seen: Type.String({ description: "Names exactly what was shown. A yes counts only for this." }),
  target: Type.String({ description: "The state of what it would change." }),
  by: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "The groups whoever answers must be in, all of them, when it isn't its own person.",
    }),
  ),
  because: Type.Optional(Type.String({ description: "The rule that asks, in words." })),
});
export type Question = Static<typeof Question>;

/** What a change says about itself, for the company's rules and for the checks that it happens once. */
export const Act = Type.Object({
  /** What rules can look at, such as what it costs. They hold nobody's data. */
  facts: Type.Record(Type.String(), Type.Union([Type.String(), Type.Number()])),
  /** What may be done only once, ever, such as one order. */
  once: Text,
  /** What it changes. Two changes to the same thing never run at the same time. */
  touches: Type.Array(Type.String()),
  /** Whose work it is besides its person's. None of them can be the one who agrees. */
  authors: Type.Array(Type.String()),
});
export type Act = Static<typeof Act>;

export const Run = Type.Object({
  id: Type.String(),
  task: Type.String(),
  input: Type.Unknown(),
  /** Who it runs as, whose access and yes count. */
  person: Type.String(),
  /** Who asked for it, who may be someone else. */
  askedBy: Type.String(),
  via: Via,
  /** What it came from, such as an inbox thread or a routine. */
  origin: Text,
  /** The run that started it, and its name among that run's own. */
  parent: Text,
  step: Text,
  state: RunState,
  /** When it next moves. Null while it waits for a person or for its own runs. */
  due: Text,
  /** What its person was last shown. It is open until they say yes. */
  question: OrNull(Question),
  /** The question its person said yes to. */
  yes: Text,
  /** Who said yes, or the setting that let it go ahead unasked. */
  agreed: Text,
  /** What it said about itself when it was last weighed. */
  act: OrNull(Act),
  /** When a change began that happened or may have. */
  acted: Text,
  /** Whether it changes anything outside its own run, once that is known. */
  change: Type.Boolean(),
  /** Whether it has passed its question. It isn't asked again each time it waits. */
  passed: Type.Boolean(),
  /** Whether the try under way has begun, so the change may have happened. */
  began: Type.Boolean(),
  /** Whether it waits because its person can no longer do it. */
  stuck: Type.Boolean(),
  /** Whether one of its own runs ended while it was busy, so it looks again. */
  poked: Type.Boolean(),
  /** What its task kept the last time it waited. */
  memo: Type.Unknown(),
  result: Type.Unknown(),
  error: Text,
  tries: Type.Integer(),
  /** The try that has it, and until when, unless its process renews that. */
  holder: Text,
  lease: Text,
  created: Type.String(),
  ended: Text,
});
export type Run = Static<typeof Run>;

export const Happened = Type.Enum([
  "started",
  "asked",
  "agreed",
  "declined",
  "began",
  "done",
  "failed",
  "unknown",
  "stopped",
  "retried",
  "settled",
  "stuck",
  "taken_over",
  "told",
]);
export type Happened = Static<typeof Happened>;

/**
 * One thing that happened to a run. Lines are only ever added. They outlive the run's own row, so
 * each says what the work was and whose.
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
  shown: Text,
  seen: Text,
  target: Text,
  because: Text,
  /** The task's own short words for how it went, with nobody's data in them. */
  outcome: Text,
  error: Text,
});
export type Line = Static<typeof Line>;

/** The lines whose reason is a note that a person wrote, so it goes when the words do. */
export const NOTED: readonly Happened[] = ["agreed", "declined", "settled"];

/** Whether it waits for its person's answer. */
export const isAsking = ({
  state,
  question,
  yes,
}: Pick<Run, "state" | "question" | "yes">): boolean =>
  state === "waiting" && question !== null && yes === null;

const OVER: ReadonlySet<RunState> = new Set<RunState>(["done", "failed", "unknown", "stopped"]);
/** Whether it needs someone: its person can't do it, or nobody knows if its change happened. */
export const needsSomeone = ({ stuck, state }: Pick<Run, "stuck" | "state">): boolean =>
  stuck || state === "unknown";

export const isOver = ({ state }: Pick<Run, "state">): boolean => OVER.has(state);
