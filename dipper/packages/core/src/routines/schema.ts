// A routine (concept/routines.md): what a person has Dipper do by itself, on a schedule, at one time,
// or when a check on data turns true.
// Kept free of Node built-ins so browser code can share its schemas later.
import Type, { type Static } from "typebox";
import { Role } from "../access/result.ts";
import { PlainSchedule } from "../schedule/plain.ts";
import {
  CheckChanges,
  CheckChannel,
  CheckFound,
  CheckInput,
  EmailOff,
  RoutineCheck,
} from "./checks/schema.ts";

/** The most active routines one person may have that use AI. */
export const MAX_ACTIVE_ROUTINES = 10;
/** The most active alerts and routines that run a task, which use none. */
export const MAX_ACTIVE_PLAIN = 25;

export const RoutineKind = Type.Enum(["recurring", "one_off"]);
export type RoutineKind = Static<typeof RoutineKind>;

export const RoutineDelivery = Type.Enum(["always", "quiet_when_unchanged"]);
export type RoutineDelivery = Static<typeof RoutineDelivery>;

const RoutineChannel = CheckChannel;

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

/** What the table keeps of a routine the workspace owns, beside its access in access.yaml. */
const WorkspaceHolding = Type.Object({
  /** Who handed it over, who gets its ordinary reports. */
  by: Type.String(),
  /** Whose sign-in it reads each MCP server with: the server's ID, and the lender's email. */
  lent: Type.Record(Type.String(), Type.String()),
});

/** A routine as its table keeps it. */
export const StoredRoutine = Type.Object({
  id: Type.String(),
  /** The owner's email, in lowercase, or the routine's own key where the workspace owns it. */
  owner: Type.String(),
  /** Set for a routine the workspace owns. */
  workspace: Type.Optional(Type.Union([WorkspaceHolding, Type.Null()])),
  name: Type.String(),
  kind: RoutineKind,
  /** The condition that starts it by turning true, looked at on its schedule. */
  check: Type.Optional(Type.Union([RoutineCheck, Type.Null()])),
  schedule: Type.Union([Type.String(), Type.Null()]),
  runAt: Type.Union([Type.String(), Type.Null()]),
  prompt: Type.Union([Type.String(), Type.Null()]),
  skill: Type.Union([Type.String(), Type.Null()]),
  skillInputs: Type.Record(Type.String(), Type.String()),
  /** Optional command or function to run before the AI turn, or on its own without AI. */
  task: Type.Optional(Type.Union([TaskCall, Type.Null()])),
  delivery: RoutineDelivery,
  /** Where reports and notices go: Inbox, email, or both. Defaults to both for alerts where email is set up, and inbox otherwise. */
  channel: Type.Optional(Type.Union([RoutineChannel, Type.Null()])),
  conversation: Type.Union([Type.String(), Type.Null()]),
  grants: Type.Array(RoutineGrant),
  state: RoutineState,
  pausedReason: Type.Union([Type.String(), Type.Null()]),
  createdAt: Type.String(),
  updatedAt: Type.String(),
});
export type StoredRoutine = Static<typeof StoredRoutine>;

/** Whether an AI model does its work, in a chat. */
export const usesAi = ({
  prompt = null,
  skill = null,
}: Partial<Pick<StoredRoutine, "prompt" | "skill">>): boolean => prompt !== null || skill !== null;
/** A routine that watches data. */
export type Checking = StoredRoutine & { readonly check: RoutineCheck };
export const isChecking = <R extends StoredRoutine>(
  routine: R,
): routine is R & { readonly check: RoutineCheck } => Boolean(routine.check);

/** Whether it does anything itself. One with only a check, an alert, just sends a message. */
export const doesWork = (routine: StoredRoutine): boolean =>
  usesAi(routine) || Boolean(routine.task);

/** Whether it is a one-off that has run. A check that ended after telling can be turned on again. */
export const hasRunOnce = ({ kind, state }: Pick<StoredRoutine, "kind" | "state">): boolean =>
  kind === "one_off" && state === "completed";

/** A routine with its newest run and total spend, which come from its runs. */
export const Routine = Type.Object({
  ...StoredRoutine.properties,
  lastRun: Type.Union([RoutineLastRun, Type.Null()]),
  spendUsd: Type.Number(),
});
export type Routine = Static<typeof Routine>;

const AccessFields = {
  role: Role,
  groups: Type.Array(Type.String()),
  scopes: Type.Array(Type.String()),
};

/** A routine the workspace owns, as people see it: what it may see and do, and whose sign-ins it has. */
export const WorkspaceView = Type.Object({
  ...AccessFields,
  by: Type.String({ description: "Who handed it to the workspace." }),
  lent: Type.Array(Type.Object({ server: Type.String(), by: Type.String() }), {
    description: "Each MCP server it reads with someone's sign-in, and whose.",
  }),
});
export type WorkspaceView = Static<typeof WorkspaceView>;

/** What only a routine's owner reads, or who looks after one the workspace owns. */
const OwnerFields = Type.Pick(Routine, [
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
  ...Type.Omit(Type.Omit(Routine, Type.KeyOf(OwnerFields)), ["workspace"]).properties,
  workspace: Type.Optional(WorkspaceView),
  scheduleInWords: Type.String({
    description: "The schedule in words, in the client's time zone, such as Weekdays at 9:00 AM.",
  }),
  nextRunAt: Type.Union([Type.String(), Type.Null()], {
    description:
      "When it next runs, as an ISO 8601 instant, or null when it is paused or completed.",
  }),
  checkInWords: Type.Optional(
    Type.String({
      description:
        "What its check watches for, such as Conversion rate falls below 2%. Left out of routine.list, and for a check somebody wrote as SQL.",
    }),
  ),
  waiting: Type.Optional(
    Type.String({
      description: "Why an active routine won't do its AI work for now, such as chat being off.",
    }),
  ),
  emailOff: EmailOff,
  ...Type.Partial(OwnerFields).properties,
});
export type RoutineView = Static<typeof RoutineView>;

/** What a routine the workspace owns may see and do. */
const RoutineAccess = Type.Object({
  role: Type.Union([...Role.anyOf], {
    description: "viewer, editor or developer. Never more than your own.",
  }),
  groups: Type.Optional(
    Type.Array(Type.String({ minLength: 1 }), {
      maxItems: 50,
      uniqueItems: true,
      description: "Groups of yours to put it in, such as finance.",
    }),
  ),
  scopes: Type.Optional(
    Type.Array(Type.String({ minLength: 1 }), {
      maxItems: 50,
      uniqueItems: true,
      description: "Scopes of yours it holds directly, such as pii.",
    }),
  ),
});
export type RoutineAccess = Static<typeof RoutineAccess>;

export const RoutineTransferInput = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    ...RoutineAccess.properties,
    lend: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        maxItems: 50,
        uniqueItems: true,
        description:
          "MCP servers it may go on reading with your sign-in, by ID from mcp.list. It can read whatever you can there.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type RoutineTransferInput = Static<typeof RoutineTransferInput>;

/** One execution attempt of a routine. */
export const RoutineRun = Type.Object({
  at: Type.String(),
  outcome: RoutineRunOutcome,
  summary: Type.Union([Type.String(), Type.Null()]),
  error: Type.Union([Type.String(), Type.Null()]),
  conversation: Type.Union([Type.String(), Type.Null()]),
  costUsd: Type.Union([Type.Number(), Type.Null()]),
  /** Set for a run of its check. One with nothing to tell is quiet. */
  check: Type.Optional(CheckFound),
});
export type RoutineRun = Static<typeof RoutineRun>;

/**
 * The kernel's tasks that run a routine: its check, its chat, which only a process with an AI model
 * can, or its own task without one.
 */
export const CHECK_TASK = "command:routine.check";
export const ROUTINE_TASK = "command:routine.run";
export const PLAIN_TASK = "command:routine.task";
/** What each takes. */
export const RoutineWork = Type.Object({
  routine: Type.String(),
  /** When it was started, which is the time its run shows. */
  at: Type.String(),
  /** Whether its owner started it, so it runs even while the routine is paused. */
  manual: Type.Optional(Type.Boolean()),
  /** The time a one-off was set for as it started, so one moved since still runs at its new time. */
  runAt: Type.Optional(Type.String()),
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
    description: "The chat it runs in, or null for a routine that runs without one.",
  }),
  status: Type.Enum(["started", "finished"], {
    description:
      "A task that has finished has its result in Inbox and in routine.runs. A check that has finished without being true started nothing else.",
  }),
  checked: Type.Optional(
    Type.Union([RoutineRun, Type.Null()], {
      description:
        "What its check found, for a routine with one. The row and error are left out for anyone but its owner. Null when the check couldn't run as its owner.",
    }),
  ),
  problem: Type.Optional(
    Type.String({
      description:
        "Why a message that was due wasn't sent, which of its two channels it missed, or why the check can't run.",
    }),
  ),
});
export type RoutineRunStarted = Static<typeof RoutineRunStarted>;

const RoutineName = Type.String({
  pattern: "\\S",
  maxLength: 120,
  description: "What the routine is called.",
});

const RoutineSchedule = Type.Union([
  PlainSchedule,
  Type.String({
    pattern: "^[0-5]?\\d(\\s+\\S+){4}$",
    description:
      "When a recurring routine runs, or its check is looked at: a five-field cron expression in the client's time zone, such as 0 9 * * 1-5 for weekdays at 9:00 AM. The minute is one number, so it runs once an hour at most.",
  }),
]);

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
    "Optional command or function to run. Alone, it runs with no chat and no AI model and puts the result in Inbox. Combined with a prompt or skill, Dipper runs it first and passes its output to the AI turn as data. A task that changes something waits until its owner permits it.",
});

export const RoutineCreateInput = Type.Object(
  {
    name: Type.Optional(
      Type.String({
        ...RoutineName,
        description:
          "What the routine is called. A check with a preset names itself when this is left out, such as Net revenue goes above 50000.",
      }),
    ),
    schedule: Type.Optional(RoutineSchedule),
    check: Type.Optional(CheckInput),
    runAt: Type.Optional(RoutineRunAt),
    prompt: Type.Optional(RoutinePrompt),
    skill: Type.Optional(RoutineSkill),
    skillInputs: Type.Optional(SkillInputValues),
    task: Type.Optional(Type.Union([RoutineTaskInput, Type.Null()])),
    delivery: Type.Optional(RoutineDelivery),
    channel: Type.Optional(RoutineChannel),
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
    check: Type.Optional(CheckChanges),
    runAt: Type.Optional(RoutineRunAt),
    prompt: Type.Optional(Type.Union([RoutinePrompt, Type.Null()])),
    skill: Type.Optional(Type.Union([RoutineSkill, Type.Null()])),
    skillInputs: Type.Optional(SkillInputValues),
    task: Type.Optional(Type.Union([RoutineTaskInput, Type.Null()])),
    delivery: Type.Optional(RoutineDelivery),
    channel: Type.Optional(RoutineChannel),
  },
  { additionalProperties: false },
);
export type RoutineUpdateInput = Static<typeof RoutineUpdateInput>;
