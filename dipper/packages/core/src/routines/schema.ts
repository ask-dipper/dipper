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

/**
 * What a routine runs in place of a prompt, with no chat and no AI model: a command, or a Python
 * function, and what it is given.
 */
export const TaskCall = Type.Object(
  {
    name: Type.String({
      pattern: "^(?:command|function):\\S+$",
      description:
        "function: and a saved function's name, such as function:workspace.weekly_report, or command: and a command's, such as command:load.start.",
    }),
    input: Type.Record(Type.String(), Type.Unknown(), {
      description:
        "What it is given: for a function, its tables and params as function.run takes them, and for a command, its input.",
    }),
  },
  { additionalProperties: false },
);
export type TaskCall = Static<typeof TaskCall>;

const FUNCTION = "function:";

/** The command that does the task. A function is run by function.run. */
export function callOf({ name, input }: TaskCall): {
  readonly command: string;
  readonly input: Record<string, unknown>;
} {
  return name.startsWith(FUNCTION)
    ? { command: "function.run", input: { ...input, name: name.slice(FUNCTION.length) } }
    : { command: name.slice("command:".length), input };
}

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

/** A routine as its table keeps it. */
export const StoredRoutine = Type.Object({
  id: Type.String(),
  /** The owner's email, in lowercase. */
  owner: Type.String(),
  name: Type.String(),
  kind: RoutineKind,
  senders: Type.Optional(Type.Union([Type.Array(Type.String()), Type.Null()])),
  /** Its owner's alert that starts it by turning true, in place of a schedule. */
  alert: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  schedule: Type.Union([Type.String(), Type.Null()]),
  runAt: Type.Union([Type.String(), Type.Null()]),
  prompt: Type.Union([Type.String(), Type.Null()]),
  skill: Type.Union([Type.String(), Type.Null()]),
  skillInputs: Type.Record(Type.String(), Type.String()),
  /** Set for a routine without a chat, which has no prompt or skill. */
  task: Type.Optional(Type.Union([TaskCall, Type.Null()])),
  delivery: RoutineDelivery,
  conversation: Type.Union([Type.String(), Type.Null()]),
  grants: Type.Array(RoutineGrant),
  state: RoutineState,
  pausedReason: Type.Union([Type.String(), Type.Null()]),
  createdAt: Type.String(),
  updatedAt: Type.String(),
});
export type StoredRoutine = Static<typeof StoredRoutine>;

/** A routine with its newest run and total spend, which come from its runs. */
export const Routine = Type.Object({
  ...StoredRoutine.properties,
  lastRun: Type.Union([RoutineLastRun, Type.Null()]),
  spendUsd: Type.Number(),
});
export type Routine = Static<typeof Routine>;

/** What only a routine's owner reads. */
const OwnerFields = Type.Pick(Routine, [
  "senders",
  "alert",
  "prompt",
  "skill",
  "skillInputs",
  "task",
  "conversation",
  "grants",
]);

/**
 * A routine as the commands return it, with its schedule in plain words and its next run time.
 * Owner-only fields (prompt, skill, skillInputs, task, conversation, grants) are omitted when an admin
 * inspects another person's routine.
 */
export const RoutineView = Type.Object({
  ...Type.Omit(Routine, Type.KeyOf(OwnerFields)).properties,
  scheduleInWords: Type.String({
    description: "The schedule in words, in the client's time zone, such as Weekdays at 9:00 AM.",
  }),
  nextRunAt: Type.Union([Type.String(), Type.Null()], {
    description:
      "When it next runs, as an ISO 8601 instant, or null when it is paused or completed.",
  }),
  ...Type.Partial(OwnerFields).properties,
  needs: Type.Optional(
    Type.String({
      description:
        "What its task would change, while its owner hasn't permitted that. It runs nothing until they do.",
    }),
  ),
});
export type RoutineView = Static<typeof RoutineView>;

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

/**
 * The kernel's tasks that run a routine: in its chat, which only a process with an AI model can, or
 * its own task without one.
 */
export const ROUTINE_TASK = "command:routine.run";
export const PLAIN_TASK = "command:routine.task";
/** What both take. */
export const RoutineWork = Type.Object({
  routine: Type.String(),
  /** When it was started, which is the time its run shows. */
  at: Type.String(),
  /** The message that started it. */
  message: Type.Optional(Type.String()),
  /** Whether its owner started it, so it runs even while the routine is paused. */
  manual: Type.Optional(Type.Boolean()),
});
export type RoutineWork = Static<typeof RoutineWork>;

/** What a turn that started needs to say how it went, however much later that is. */
const RoutineTurn = Type.Object({
  /** What its conversation had cost before, or null where that is read once the turn is over. */
  beforeCost: Type.Union([Type.Number(), Type.Null()]),
  timezone: Type.String(),
  delivery: RoutineDelivery,
  updatedAt: Type.String(),
});
export type RoutineTurn = Static<typeof RoutineTurn>;

/** What a run keeps while its turn goes on, or waits for an answer or a followed run. */
export const RoutineMemo = Type.Object({
  conversation: Type.String(),
  turn: RoutineTurn,
  waiting: Type.Boolean(),
  questionId: Type.Union([Type.String(), Type.Null()]),
  costUsd: Type.Union([Type.Number(), Type.Null()]),
});
export type RoutineMemo = Static<typeof RoutineMemo>;

/** What a routine's run comes to, with why one that never started didn't. */
export const RoutineResult = Type.Object({
  ...RoutineRun.properties,
  /** Whether it was stopped by a limit, or by the routine being gone for good. */
  refused: Type.Optional(Type.Enum(["conflict", "forbidden", "not_found", "upstream"])),
});
export type RoutineResult = Static<typeof RoutineResult>;

/** A removed routine's ID, as routine.remove returns it. */
export const RemovedRoutine = Type.Object({ id: Type.String() });

/** What routine.run returns once the turn is queued. */
export const RoutineRunStarted = Type.Object({
  id: Type.String(),
  conversation: Type.Union([Type.String(), Type.Null()], {
    description: "The chat it runs in, or null for a routine that runs a task without one.",
  }),
  status: Type.Enum(["started", "finished"], {
    description: "A task that has finished has its result in Inbox and in routine.runs.",
  }),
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

const RoutineTaskInput = Type.Object(TaskCall.properties, {
  additionalProperties: false,
  description:
    "Runs this in place of a prompt or skill, with no chat and no AI model, and puts the result in Inbox. A task that changes something waits until its owner permits it.",
});

const MessageSenders = Type.Array(Type.String({ minLength: 1 }), {
  minItems: 1,
  description:
    "Instead of schedule or runAt, run when you receive a message from these coworker handles or emails (inbox.people). Every write will ask.",
});

const StartingAlert = Type.String({
  minLength: 1,
  description:
    "Instead of schedule, runAt or senders, run each time this alert of yours turns true, by its ID from alert.list. It runs whenever the alert would send its message that it is true, so the alert's own options say how often.",
});

export const RoutineCreateInput = Type.Object(
  {
    name: RoutineName,
    schedule: Type.Optional(RoutineSchedule),
    senders: Type.Optional(MessageSenders),
    alert: Type.Optional(StartingAlert),
    runAt: Type.Optional(RoutineRunAt),
    prompt: Type.Optional(RoutinePrompt),
    skill: Type.Optional(RoutineSkill),
    skillInputs: Type.Optional(SkillInputValues),
    task: Type.Optional(RoutineTaskInput),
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
    senders: Type.Optional(MessageSenders),
    alert: Type.Optional(StartingAlert),
    runAt: Type.Optional(RoutineRunAt),
    prompt: Type.Optional(Type.Union([RoutinePrompt, Type.Null()])),
    skill: Type.Optional(Type.Union([RoutineSkill, Type.Null()])),
    skillInputs: Type.Optional(SkillInputValues),
    task: Type.Optional(RoutineTaskInput),
    delivery: Type.Optional(RoutineDelivery),
  },
  { additionalProperties: false },
);
export type RoutineUpdateInput = Static<typeof RoutineUpdateInput>;
