// A routine (concept/routines.md): a person's scheduled prompt or skill run in chat.
// Kept free of Node built-ins so browser code can share its schemas later.
import Type, { type Static } from "typebox";

/** The most active routines one person may have. */
export const MAX_ACTIVE_ROUTINES = 10;

export const RoutineKind = Type.Enum(["recurring", "one_off"]);
export type RoutineKind = Static<typeof RoutineKind>;

export const RoutineDelivery = Type.Enum(["always", "quiet_when_unchanged"]);
export type RoutineDelivery = Static<typeof RoutineDelivery>;

const RoutineState = Type.Enum(["active", "paused", "completed"]);

const RoutineRunOutcome = Type.Enum(["ran", "quiet", "waiting", "skipped", "failed"]);

/** One target-scoped permission grant attached to a routine. */
const RoutineGrant = Type.Object(
  {
    id: Type.String(),
    command: Type.String(),
    target: Type.String(),
    label: Type.String(),
    grantedAt: Type.String(),
  },
  { additionalProperties: false },
);
export type RoutineGrant = Static<typeof RoutineGrant>;

const RoutineLastRun = Type.Object({
  at: Type.String(),
  outcome: RoutineRunOutcome,
});

/** A routine as the store keeps it, including its newest run and total spend. */
export const Routine = Type.Object({
  id: Type.String(),
  /** The owner's email, in lowercase. */
  owner: Type.String(),
  name: Type.String(),
  kind: RoutineKind,
  schedule: Type.Union([Type.String(), Type.Null()]),
  runAt: Type.Union([Type.String(), Type.Null()]),
  prompt: Type.Union([Type.String(), Type.Null()]),
  skill: Type.Union([Type.String(), Type.Null()]),
  skillInputs: Type.Record(Type.String(), Type.String()),
  delivery: RoutineDelivery,
  conversation: Type.Union([Type.String(), Type.Null()]),
  grants: Type.Array(RoutineGrant),
  state: RoutineState,
  pausedReason: Type.Union([Type.String(), Type.Null()]),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  lastRun: Type.Union([RoutineLastRun, Type.Null()]),
  spendUsd: Type.Number(),
});
export type Routine = Static<typeof Routine>;

/**
 * A routine as the commands return it, with its schedule in plain words and its next run time.
 * Owner-only fields (prompt, skill, skillInputs, conversation, grants) are omitted when an admin
 * inspects another person's routine.
 */
export const RoutineView = Type.Object({
  id: Type.String(),
  owner: Type.String(),
  name: Type.String(),
  kind: RoutineKind,
  schedule: Type.Union([Type.String(), Type.Null()]),
  runAt: Type.Union([Type.String(), Type.Null()]),
  delivery: RoutineDelivery,
  state: RoutineState,
  pausedReason: Type.Union([Type.String(), Type.Null()]),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  lastRun: Type.Union([RoutineLastRun, Type.Null()]),
  spendUsd: Type.Number(),
  scheduleInWords: Type.String({
    description: "The schedule in words, in the client's time zone, such as Weekdays at 9:00 AM.",
  }),
  nextRunAt: Type.Union([Type.String(), Type.Null()], {
    description:
      "When it next runs, as an ISO 8601 instant, or null when it is paused or completed.",
  }),
  prompt: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  skill: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  skillInputs: Type.Optional(Type.Record(Type.String(), Type.String())),
  conversation: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  grants: Type.Optional(Type.Array(RoutineGrant)),
});
export type RoutineView = Static<typeof RoutineView>;

/** The original turn settings needed when an answer or a followed run resumes it. */
export const RoutineContinuation = Type.Object({
  beforeCost: Type.Number(),
  timezone: Type.String(),
  delivery: RoutineDelivery,
  updatedAt: Type.String(),
});
export type RoutineContinuation = Static<typeof RoutineContinuation>;

export const WaitingRoutine = Type.Object({
  routineId: Type.String(),
  requestId: Type.String(),
  at: Type.String(),
  continuation: RoutineContinuation,
});
export type WaitingRoutine = Static<typeof WaitingRoutine>;

/** One execution attempt of a routine. */
export const RoutineRun = Type.Object({
  at: Type.String(),
  outcome: RoutineRunOutcome,
  summary: Type.Union([Type.String(), Type.Null()]),
  error: Type.Union([Type.String(), Type.Null()]),
  conversation: Type.Union([Type.String(), Type.Null()]),
  costUsd: Type.Union([Type.Number(), Type.Null()]),
});
export type RoutineRun = Static<typeof RoutineRun>;

/** A removed routine's ID, as routine.remove returns it. */
export const RemovedRoutine = Type.Object({ id: Type.String() });

/** What routine.run returns once the turn is queued. */
export const RoutineRunStarted = Type.Object({
  id: Type.String(),
  conversation: Type.String(),
  status: Type.Literal("started"),
});
export type RoutineRunStarted = Static<typeof RoutineRunStarted>;

const RoutineName = Type.String({
  pattern: "\\S",
  maxLength: 120,
  description: "What the routine is called.",
});

const RoutineSchedule = Type.String({
  pattern: "^[0-5]?\\d(\\s+\\S+){4}$",
  description:
    "When a recurring routine runs: a five-field cron expression in the client's time zone, such as 0 9 * * 1-5 for weekdays at 9:00 AM. The minute is one number, so it runs once an hour at most.",
});

const RoutineRunAt = Type.String({
  minLength: 1,
  description:
    "When a one-off routine runs: an ISO 8601 timestamp with a time zone offset or Z, such as 2026-11-19T09:00:00-05:00.",
});

const RoutinePrompt = Type.String({
  pattern: "\\S",
  maxLength: 4000,
  description: "What the agent should do when the routine runs.",
});

const RoutineSkill = Type.String({
  pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
  maxLength: 64,
  description: "A named skill the routine runs on each execution, such as weekly-review.",
});

const SkillInputValues = Type.Record(Type.String(), Type.String(), {
  description: "Answers to the bound skill's declared inputs, keyed by input name.",
});

export const RoutineCreateInput = Type.Object(
  {
    name: RoutineName,
    schedule: Type.Optional(RoutineSchedule),
    runAt: Type.Optional(RoutineRunAt),
    prompt: Type.Optional(RoutinePrompt),
    skill: Type.Optional(RoutineSkill),
    skillInputs: Type.Optional(SkillInputValues),
    delivery: Type.Optional(RoutineDelivery),
    conversation: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          "For a one-off routine only: an existing conversation ID or 'current' to follow up in this conversation. Leave out to start a new conversation when it runs.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type RoutineCreateInput = Static<typeof RoutineCreateInput>;

export const RoutineUpdateInput = Type.Object(
  {
    id: Type.String(),
    name: Type.Optional(RoutineName),
    schedule: Type.Optional(RoutineSchedule),
    runAt: Type.Optional(RoutineRunAt),
    prompt: Type.Optional(Type.Union([RoutinePrompt, Type.Null()])),
    skill: Type.Optional(Type.Union([RoutineSkill, Type.Null()])),
    skillInputs: Type.Optional(SkillInputValues),
    delivery: Type.Optional(RoutineDelivery),
  },
  { additionalProperties: false },
);
export type RoutineUpdateInput = Static<typeof RoutineUpdateInput>;
