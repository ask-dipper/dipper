// routine.trial (concept/routines.md#a-routine-without-ai): what a function would change in other
// tools now, for the question about a routine that will run it.
import Type from "typebox";
import { defineCommand, type Command, type Commands } from "../command.ts";
import { ApplyInput } from "../connections/apply.ts";
import { Proposed } from "../functions/schema.ts";
import { triedOut } from "../routines/trial.ts";

export const routineTrialCommand = (commands: Commands): Command =>
  defineCommand({
    name: "routine.trial",
    description:
      "Tries out a function a routine would run with function.apply, and lists what it would change in other tools now. It sends nothing. It has a routine's 10 minutes, 1,000 calls and 100 MB, and waits its turn with the functions routines run. Dipper does this by itself before it asks about such a routine.",
    input: Type.Pick(ApplyInput, ["name", "tables", "params", "code"]),
    output: Proposed,
    effects: "read",
    // In chat Dipper runs it for the question. A model that wants the list has function.run.
    agent: false,
    mcp: false,
    role: "viewer",
    run: async (input, context) => ({
      result: await triedOut(commands, context, input, { now: true }),
    }),
  });
