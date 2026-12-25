// The routine commands (concept/routines.md): each person schedules prompts or skills in chat,
// and admins list, pause, and remove anyone's without reading their prompt, skill, or runs.
import Type from "typebox";
import { defineCommand, type Command, type Commands } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  createRoutine,
  foundRoutine,
  grantRoutine,
  ownedRoutine,
  pauseRoutine,
  removeRoutine,
  resumeRoutine,
  revokeRoutineGrant,
  routinesOf,
  updateRoutine,
} from "../routines/lifecycle.ts";
import { runRoutineNow } from "../routines/manual.ts";
import {
  RemovedRoutine,
  RoutineCreateInput,
  RoutineRun,
  RoutineRunStarted,
  RoutineUpdateInput,
  RoutineView,
} from "../routines/schema.ts";
import { viewOfRoutine } from "../routines/validate.ts";
import { parseInstant } from "../schedule/cron.ts";
import { personOf } from "../access/person.ts";

const OneRoutine = Type.Object({ id: Type.String() }, { additionalProperties: false });
const MAX_RUNS = 500;

export const routineList = defineCommand({
  name: "routine.list",
  description:
    "Lists your routines, or everyone's for an admin, each with its state, schedule, and newest run.",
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
  mcp: "developer",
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
    const list = await routinesOf(context).list(
      everyone ? {} : { owner: personOf(context), conversation },
    );
    return { result: list.map((routine) => viewOfRoutine(context, routine)) };
  },
});

export const routineGet = defineCommand({
  name: "routine.get",
  description: "Reads one of your routines, or anyone's for an admin.",
  input: OneRoutine,
  output: RoutineView,
  effects: "read",
  mcp: "developer",
  role: "viewer",
  run: async ({ id }, context) => ({
    result: viewOfRoutine(context, await foundRoutine(context, id)),
  }),
});

export const routinePause = defineCommand({
  name: "routine.pause",
  description:
    "Pauses one of your routines, or anyone's for an admin, keeping its history while stopping future runs.",
  input: OneRoutine,
  output: RoutineView,
  effects: "write",
  mcp: "developer",
  role: "viewer",
  run: async ({ id }, context) => ({
    result: viewOfRoutine(context, await pauseRoutine(context, id)),
  }),
});

export const routineResume = defineCommand({
  name: "routine.resume",
  description: "Resumes one of your paused routines.",
  input: OneRoutine,
  output: RoutineView,
  effects: "write",
  mcp: "developer",
  role: "viewer",
  run: async ({ id }, context) => ({
    result: viewOfRoutine(context, await resumeRoutine(context, id)),
  }),
});

export const routineRemove = defineCommand({
  name: "routine.remove",
  description:
    "Removes one of your routines, or anyone's for an admin, keeping its conversation intact.",
  input: OneRoutine,
  output: RemovedRoutine,
  effects: "write",
  mcp: "developer",
  role: "viewer",
  run: async ({ id }, context) => ({ result: await removeRoutine(context, id) }),
});

export const routineRuns = defineCommand({
  name: "routine.runs",
  description:
    "Searches the run history and summaries of one of your routines, newest first, by keyword and date range.",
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
  mcp: "developer",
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

export const routineGrantAdd = defineCommand({
  name: "routine.grant.add",
  description:
    "Lets one of your recurring routines make a change on its later runs without asking you, as Allow always for this routine does in chat. It covers that command on the one thing the input names, such as publishing one app. Changes to access or keys, removals, and most others can't be allowed ahead.",
  example: {
    id: "3f0c2a4e",
    command: "app.publish",
    input: { app: "weekly-sales" },
  },
  input: Type.Object(
    {
      id: Type.String({ minLength: 1 }),
      command: Type.String({
        minLength: 1,
        description: "The command to allow, such as app.publish.",
      }),
      input: Type.Record(Type.String(), Type.Unknown(), {
        description: "The input the routine would give it, which names what it may change.",
      }),
    },
    { additionalProperties: false },
  ),
  output: RoutineView,
  effects: "write",
  // Lasting permission to act unattended is a person's to give, never an AI model's.
  agent: false,
  mcp: false,
  role: "viewer",
  run: async (input, context) => ({
    result: viewOfRoutine(context, await grantRoutine(context, input)),
  }),
});

export const routineGrantRevoke = defineCommand({
  name: "routine.grant.revoke",
  description: "Revokes a saved permission grant from one of your routines.",
  input: Type.Object(
    {
      id: Type.String({ minLength: 1 }),
      grantId: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  output: RoutineView,
  effects: "write",
  mcp: "developer",
  role: "viewer",
  run: async ({ id, grantId }, context) => ({
    result: viewOfRoutine(context, await revokeRoutineGrant(context, id, grantId)),
  }),
});

/** The commands that check or run a routine's task, which may be any other command. */
export function routineTaskCommands(commands: Commands): Command[] {
  const routineCreate = defineCommand({
    name: "routine.create",
    description:
      "Creates a routine from a prompt, a skill, or both, which runs in a chat, or from a task, which runs one function or command with no chat and no AI model. Use senders for incoming messages, alert to start when an alert of yours turns true, schedule for a recurring time, or runAt for a one-off.",
    input: RoutineCreateInput,
    output: RoutineView,
    effects: "write",
    mcp: "developer",
    role: "viewer",
    run: async (input, context) => ({
      result: viewOfRoutine(context, await createRoutine(context, commands, input)),
    }),
  });

  const routineUpdate = defineCommand({
    name: "routine.update",
    description: "Changes one of your routines. Only the settings given change.",
    input: RoutineUpdateInput,
    output: RoutineView,
    effects: "write",
    mcp: "developer",
    role: "viewer",
    run: async (input, context) => ({
      result: viewOfRoutine(context, await updateRoutine(context, commands, input)),
    }),
  });

  const routineRun = defineCommand({
    name: "routine.run",
    description: "Runs one of your routines now: in its conversation, or its task without one.",
    input: OneRoutine,
    output: RoutineRunStarted,
    effects: "write",
    mcp: "developer",
    role: "viewer",
    run: async ({ id }, context) => ({ result: await runRoutineNow(context, commands, id) }),
  });

  return [routineCreate, routineUpdate, routineRun];
}
