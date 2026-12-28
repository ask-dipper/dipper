// The routine commands (concept/routines.md): each person schedules prompts or skills in chat,
// and admins list, pause, and remove anyone's without reading their prompt, skill, or runs.
import Type from "typebox";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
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
  RoutineTransferInput,
  RoutineUpdateInput,
  RoutineView,
  type Routine,
} from "../routines/schema.ts";
import { viewOfRoutine } from "../routines/validate.ts";
import { keeperOf, lendRoutine, takeRoutine, transferRoutine } from "../routines/workspace.ts";
import { parseInstant } from "../schedule/cron.ts";

const OneRoutine = Type.Object({ id: Type.String() }, { additionalProperties: false });
const MAX_RUNS = 500;

const viewed = async (context: Context, routine: Routine): Promise<RoutineView> =>
  viewOfRoutine(context, await keeperOf(context), routine);

export const routineList = defineCommand({
  name: "routine.list",
  description:
    "Lists your routines and the workspace's that you look after, or everyone's for an admin, each with its state, schedule, and newest run.",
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
    const keeper = await keeperOf(context);
    const list = await routinesOf(context).list({ conversation });
    return {
      result: list
        .filter((routine) => everyone || keeper.has(routine))
        .map((routine) => viewOfRoutine(context, keeper, routine)),
    };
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
  mcp: "developer",
  role: "viewer",
  run: async ({ id }, context) => ({
    result: await viewed(context, await pauseRoutine(context, id)),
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
    result: await viewed(context, await grantRoutine(context, input)),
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
    result: await viewed(context, await revokeRoutineGrant(context, id, grantId)),
  }),
});

/** Who hands routines over, by themselves: an AI model gives nothing lasting access. */
const KEEPERS = { role: "developer", orAdmin: true, agent: false, mcp: false } as const;

export const routineTake = defineCommand({
  name: "routine.take",
  description:
    "Makes a routine the workspace owns yours. It then runs with your access and sign-ins, in a new chat, and what was allowed ahead ends.",
  input: OneRoutine,
  output: RoutineView,
  effects: "write",
  ...KEEPERS,
  run: async ({ id }, context) => ({
    result: await viewed(
      context,
      await takeRoutine(context, await ownedRoutine(context, id, "take it")),
    ),
  }),
});

export const routineLend = defineCommand({
  name: "routine.lend",
  description:
    "Lets a routine the workspace owns read an MCP server with your sign-in, or stops it. It can read whatever you can there, private channels and pages included, and everyone who looks after it sees what it reports. It changes nothing there in your name unless you say yes each time.",
  example: { id: "3f0c2a4e", server: "slack", lend: true },
  input: Type.Object(
    {
      id: Type.String({ minLength: 1 }),
      server: Type.String({ minLength: 1, description: "The server's ID, from mcp.list." }),
      lend: Type.Boolean({ description: "False takes your sign-in back." }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ id: Type.String(), server: Type.String(), lent: Type.Boolean() }),
  effects: "write",
  role: "viewer",
  agent: false,
  mcp: false,
  run: async ({ id, server, lend }, context) => {
    // Whoever lent one may take it back after they stop looking after the routine.
    const routine = lend
      ? await ownedRoutine(context, id, "lend it a sign-in")
      : await routinesOf(context).get(id);
    if (routine === undefined) {
      throw new CommandError("not_found", `There is no routine ${id}.`);
    }
    await lendRoutine(context, routine, { server, lend });
    return { result: { id, server, lent: lend } };
  },
});

/** The commands that check or run a routine's task, which may be any other command. */
export function routineTaskCommands(commands: Commands): Command[] {
  const routineCreate = defineCommand({
    name: "routine.create",
    description:
      "Creates a routine from a prompt, a skill, or both, which runs in a chat, or from a task, which runs one function or command with no chat and no AI model. Use alert to start when an alert of yours turns true, schedule for a recurring time, or runAt for a one-off.",
    input: RoutineCreateInput,
    output: RoutineView,
    effects: "write",
    mcp: "developer",
    role: "viewer",
    run: async (input, context) => ({
      result: await viewed(context, await createRoutine(context, commands, input)),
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
      result: await viewed(context, await updateRoutine(context, commands, input)),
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

  const routineTransfer = defineCommand({
    name: "routine.transfer",
    description:
      "Hands one of your recurring routines to the workspace, so it goes on when you leave, or changes the access of one the workspace has. It then sees and does only what you give it here, never more than you can. Admins and developers with at least that access look after it. It starts a new chat, and what you allowed it ahead ends.",
    example: { id: "3f0c2a4e", role: "viewer", groups: ["finance"] },
    input: RoutineTransferInput,
    output: RoutineView,
    effects: "write",
    ...KEEPERS,
    run: async ({ id, ...access }, context) => {
      const routine = await ownedRoutine(context, id, "hand it over");
      return {
        result: await viewed(context, await transferRoutine(context, commands, routine, access)),
      };
    },
  });

  return [routineCreate, routineUpdate, routineRun, routineTransfer];
}
