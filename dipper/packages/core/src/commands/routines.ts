// The routine commands (concept/routines.md): each person has Dipper do things by itself, alerts among
// them, and admins list, pause, and remove anyone's without reading their prompt, skill, or runs.
import { personKey } from "../access/person.ts";
import Type from "typebox";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  createRoutine,
  foundRoutine,
  ownedRoutine,
  pauseRoutine,
  removeRoutine,
  resumeRoutine,
  routinesOf,
  updateRoutine,
} from "../routines/lifecycle.ts";
import {
  RemovedRoutine,
  RoutineCreateInput,
  RoutineRun,
  RoutineUpdateInput,
  RoutineView,
  type Routine,
} from "../routines/schema.ts";
import { emailOff } from "../routines/email.ts";
import { checkInWords } from "../routines/checks/settings.ts";
import { chatWait, viewOfRoutine } from "../routines/validate.ts";
import { parseInstant } from "../schedule/cron.ts";
import { routineRunCommand } from "./routine-checks.ts";

const OneRoutine = Type.Object({ id: Type.String() }, { additionalProperties: false });
const MAX_RUNS = 500;

const viewed = async (context: Context, routine: Routine): Promise<RoutineView> =>
  viewOfRoutine(context, routine, {
    waiting: await chatWait(context, [routine]),
    checkInWords: routine.check ? await checkInWords(context, routine.check) : undefined,
    emailOff: emailOff(context),
  });

export const routineList = defineCommand({
  name: "routine.list",
  description:
    "Lists your routines, alerts among them, or everyone's for an admin, each with its state, schedule, and newest run.",
  input: Type.Object(
    {
      everyone: Type.Optional(
        Type.Boolean({ description: "Every person's routines. Admins only." }),
      ),
      conversation: Type.Optional(
        Type.String({ minLength: 1, description: "Filter to routines targeting this chat ID." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(RoutineView),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ everyone = false, conversation }, context) => {
    if (everyone && !context.person.admin) {
      throw new CommandError("forbidden", "Only admins can list everyone's routines.");
    }
    if (everyone && conversation !== undefined) {
      throw new CommandError(
        "invalid_input",
        "Cannot combine everyone with a conversation filter.",
      );
    }
    const me = personKey(context.person.email);
    const list = (await routinesOf(context).list({ conversation })).filter(
      (routine) => everyone || routine.owner === me,
    );
    const waiting = await chatWait(context, list);
    return {
      result: list.map((routine) => viewOfRoutine(context, routine, { waiting })),
    };
  },
});

export const routineGet = defineCommand({
  name: "routine.get",
  description: "Reads one of your routines, or anyone's for an admin.",
  input: OneRoutine,
  output: RoutineView,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => ({
    result: await viewed(context, await foundRoutine(context, id)),
  }),
});

export const routinePause = defineCommand({
  name: "routine.pause",
  description:
    "Pauses one of your routines, or anyone's for an admin, keeping its history while stopping future runs.",
  input: OneRoutine,
  output: RoutineView,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => ({
    result: await viewed(context, await pauseRoutine(context, id)),
  }),
});

export const routineResume = defineCommand({
  name: "routine.resume",
  description:
    "Turns one of your paused routines back on, or an alert that ended after sending once.",
  input: OneRoutine,
  output: RoutineView,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => ({
    result: await viewed(context, await resumeRoutine(context, id)),
  }),
});

export const routineRemove = defineCommand({
  name: "routine.remove",
  description:
    "Removes one of your routines, or anyone's for an admin, keeping its conversation intact.",
  input: OneRoutine,
  output: RemovedRoutine,
  effects: "write",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id }, context) => ({ result: await removeRoutine(context, id) }),
});

export const routineRuns = defineCommand({
  name: "routine.runs",
  description:
    "Lists or searches the runs of one of your routines, newest first, by keyword and date range: what each reported, or for a check what it found, the row it returned, and whether a message went out. A check's runs are kept for 90 days.",
  input: Type.Object(
    {
      id: Type.String(),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_RUNS })),
      query: Type.Optional(Type.String({ minLength: 1 })),
      from: Type.Optional(Type.String({ minLength: 1 })),
      to: Type.Optional(Type.String({ minLength: 1 })),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(RoutineRun),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id, limit = 100, query, from, to }, context) => {
    await ownedRoutine(context, id, "read its runs");
    const fromIso = from === undefined ? undefined : parseInstant(from).toISOString();
    const toIso = to === undefined ? undefined : parseInstant(to).toISOString();
    if (fromIso !== undefined && toIso !== undefined && fromIso > toIso) {
      throw new CommandError("invalid_input", "from must be at or before to.");
    }
    return {
      result: await routinesOf(context).runs(id, { limit, query, from: fromIso, to: toIso }),
    };
  },
});

/** The commands that check or run a routine's task, which may be any other command. */
export function routineTaskCommands(commands: Commands): Command[] {
  const routineCreate = defineCommand({
    name: "routine.create",
    description:
      "Makes something Dipper does for you by itself. Give schedule for a recurring time, or runAt for once. Give what it does: a prompt, a skill, or both, which run in a chat, or a task, which runs one function or command with no chat and no AI model. With check, a query and a condition on its rows, it does that only when the check turns true. A check alone is an alert: it tells you, in Inbox and by email where email is set up, such as when net revenue goes above 50,000. A new check runs once first, as you, and one that fails is refused. Use routine.preview to see what a check finds before making it.",
    example: {
      check: {
        query: {
          measures: ["orders.count"],
          dates: {
            dimension: "orders.ordered_at",
            range: { operator: "in_last", count: 1, unit: "day", completed: true },
          },
        },
        preset: { measure: "orders.count", comparison: "below", threshold: 50 },
      },
      schedule: { every: "day", hour: 9 },
    },
    input: RoutineCreateInput,
    output: RoutineView,
    effects: "write",
    mcp: "analyst",
    role: "viewer",
    run: async (input, context) => ({
      result: await viewed(context, await createRoutine(context, commands, input)),
    }),
  });

  const routineUpdate = defineCommand({
    name: "routine.update",
    description:
      "Changes one of your routines. Only the settings given change, in its check too. A new query or condition runs once first, and one that fails is refused.",
    input: RoutineUpdateInput,
    output: RoutineView,
    effects: "write",
    mcp: "analyst",
    role: "viewer",
    run: async (input, context) => ({
      result: await viewed(context, await updateRoutine(context, commands, input)),
    }),
  });

  return [routineCreate, routineUpdate, routineRunCommand(commands)];
}
