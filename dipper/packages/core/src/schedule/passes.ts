// Dipper's scheduled passes, by name: what schedule.status and schedule.run answer, and the port
// they reach the passes through (concept/hosting.md#work-that-starts-by-itself). passes/open.ts
// makes the passes, and the web server's timers run the same ones.
import Type, { type Static } from "typebox";

/** Every pass, in the order schedule.status lists them. */
export const PASS_NAMES = [
  "checks",
  "routines",
  "summaries",
  "home_mirror",
  "trim_builds",
  "usage_rollup",
  "retention",
  "work",
  "news",
  "gaps",
] as const;

export const PassName = Type.Enum([...PASS_NAMES]);
export type PassName = (typeof PASS_NAMES)[number];

const OrNull = <T extends Type.TSchema>(schema: T, description: string) =>
  Type.Union([schema, Type.Null()], { description });

export const PassStatus = Type.Object({
  pass: PassName,
  about: Type.String({ description: "What the pass does." }),
  everyMinutes: Type.Integer({ description: "How often the web server's timer makes it." }),
  running: Type.Boolean({ description: "Whether one is running now, on any process." }),
  lastStartedAt: OrNull(Type.String(), "When it last started. Null when it never has."),
  lastEndedAt: OrNull(Type.String(), "When it last ended."),
  lastActedAt: OrNull(Type.String(), "When it last found something due and did it."),
  lastError: OrNull(
    Type.Object({
      at: Type.String(),
      error: Type.String({ description: "The kind of error. The server's log has more." }),
    }),
    "The last failure, in the pass or in one thing it did. It stays after later passes work.",
  ),
  next: OrNull(
    Type.String(),
    "When it next has work by the clock, for home_mirror and usage_rollup, or is next made, for the rest. Null when it never ran, or while chat is off for one that needs it.",
  ),
  late: Type.Boolean({
    description:
      "Whether it has missed several turns, as when no web server is running. False for one waiting on an AI model or on chat, and for one that never ran and can't run here.",
  }),
  unavailable: OrNull(
    Type.String(),
    "Why the process that answered can't make this pass, such as no AI model, or chat turned off. Null when it can.",
  ),
});
export type PassStatus = Static<typeof PassStatus>;

export const ScheduleStatus = Type.Object({
  passes: Type.Array(PassStatus),
  email: Type.Boolean({ description: "Whether alerts have an email channel to send on." }),
  aiModel: Type.Boolean({
    description:
      "Whether an AI model is set and chat is on, which summaries and routines with a prompt need.",
  }),
});
export type ScheduleStatus = Static<typeof ScheduleStatus>;

export const PassResult = Type.Object({
  pass: PassName,
  acted: Type.Integer({
    description:
      "How many things were due and done: checks run, routines started, summaries written, tiles read, builds started, old runs deleted, news sent, developers' Inbox items on missing data sent or updated, or 1 for a rollup.",
  }),
  errors: Type.Array(Type.String(), {
    description: "The kind of each failure in one thing it did. The rest were still done.",
  }),
});
export type PassResult = Static<typeof PassResult>;

/**
 * What the schedule commands reach. The web server hands commands the passes its timers run, and
 * the CLI opens its own when it runs a command itself, without the web server's agent and mirror.
 */
export interface Schedule {
  readonly status: () => Promise<ScheduleStatus>;
  /** Makes one pass, which does only what is due. Resolves with "running" when one is going. */
  readonly run: (pass: PassName) => Promise<PassResult | "running">;
}
