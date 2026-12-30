// What a routine's check finds (concept/alerts.md): the query one starts from, a try on current data,
// and routine.run, which looks at the check first. A check's row holds data its owner's groups may
// see, so it is the owner's alone.
import Type from "typebox";
import { hasRole } from "../access/access.ts";
import { personOf } from "../access/person.ts";
import { InputValues } from "../apps/inputs.ts";
import { appToRead } from "../apps/drafts/draft.ts";
import { AppId, Name } from "@dipper/contracts";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { formatOf, titleOf } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";
import { runCheck } from "../routines/checks/check.ts";
import { checkQueryOf } from "../routines/checks/from-dataset.ts";
import {
  CheckCondition,
  CheckQuery,
  CheckStart,
  Finding,
  type CheckResult,
} from "../routines/checks/schema.ts";
import { checkSql } from "../routines/checks/settings.ts";
import { refuseMoreThanAlerts } from "../routines/calls.ts";
import { workKey } from "../routines/due.ts";
import { checkRunView } from "../routines/history.ts";
import { ownedRoutine, routinesOf } from "../routines/lifecycle.ts";
import { runRoutineNow } from "../routines/manual.ts";
import {
  doesWork,
  isChecking,
  RoutineRunStarted,
  type Checking,
  type Routine,
} from "../routines/schema.ts";
import { callerFor } from "../routines/workspace.ts";
import { scheduleOf } from "./schedule.ts";

export const routinePreview = defineCommand({
  name: "routine.preview",
  description:
    "Runs a check on current data, as you, and says whether it is true now, with the row it returned. Give one of your routines by id, or a query with a preset or sql to try before making one. Nothing is saved or sent.",
  input: Type.Object(
    {
      id: Type.Optional(Type.String({ description: "One of your routines that has a check." })),
      query: Type.Optional(CheckQuery),
      ...CheckCondition,
    },
    { additionalProperties: false },
  ),
  output: Finding,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id, query, ...condition }, context) => {
    const sql = query === undefined ? undefined : checkSql(query, condition);
    if (id === undefined && query !== undefined && sql !== undefined) {
      return runCheck(context, { query, sql });
    }
    const only =
      query === undefined && condition.sql === undefined && condition.preset === undefined;
    if (id !== undefined && only) {
      const { check } = await ownedRoutine(context, id, "run its check");
      if (!check) {
        throw new CommandError("invalid_input", "This routine has no check to preview.");
      }
      return runCheck(context, check);
    }
    throw new CommandError(
      "invalid_input",
      "Give a routine's id, or a query with a preset or sql, not both.",
    );
  },
});

export const routineFromDataset = defineCommand({
  name: "routine.from_dataset",
  description:
    "Works out the query a check on one of an app's datasets starts from: the dataset's measures with the input values given, without its grouping, so it returns one number for the period. Dates stay relative, such as the last 7 completed days. Pass the query to routine.preview, and to routine.create in check. A derived dataset has none.",
  input: Type.Object(
    { app: AppId, dataset: Name, inputs: Type.Optional(InputValues) },
    { additionalProperties: false },
  ),
  output: CheckStart,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ app: id, dataset, inputs = {} }, context) => {
    const app = await appToRead(context, id, undefined);
    const query = checkQueryOf(app, dataset, inputs, context.weekStart);
    const meta = await visibleMeta(context);
    const known = new Map(
      meta.cubes.flatMap((cube) => cube.measures).map((measure) => [measure.name, measure]),
    );
    const measures = (query.measures ?? []).map((name) => {
      const measure = known.get(name);
      if (measure === undefined) {
        return { name, title: name };
      }
      const format = formatOf(measure);
      return { name, title: titleOf(measure), ...(format === undefined ? {} : { format }) };
    });
    return { result: { query, measures } };
  },
});

/** The routine, for its owner, or a developer for an alert, who sees none of what it finds. */
async function runnable(
  context: Context,
  id: string,
): Promise<{ readonly routine: Routine; readonly mine: boolean }> {
  const found = hasRole(context.person, "developer")
    ? await routinesOf(context).get(id)
    : undefined;
  return found !== undefined &&
    found.owner !== personOf(context) &&
    isChecking(found) &&
    !doesWork(found)
    ? { routine: found, mine: false }
    : { routine: await ownedRoutine(context, id, "run it"), mine: true };
}

/** Why a message that was due didn't go out, if one didn't. */
async function unsent(
  context: Context,
  { check: { channel } }: Checking,
  { run, message }: CheckResult,
): Promise<string | undefined> {
  if (!message || run?.sent === true) {
    return undefined;
  }
  // Only a true check is told again: a message that it cleared or failed goes out once or never.
  const again = run?.outcome === "true" ? " It tries again the next time the check is true." : "";
  if (channel !== "email") {
    return `The message couldn't be delivered.${again}`;
  }
  const { email } = await scheduleOf(context).status();
  if (!email) {
    return "This Dipper has no email set up, so nothing was sent. stack.config names the settings.";
  }
  return `The email couldn't be sent.${again}`;
}

/** What the check came to, as the person may see it: only its owner sees what it read. */
async function shownTo(
  context: Context,
  routine: Checking,
  mine: boolean,
  ran: CheckResult,
): Promise<Pick<RoutineRunStarted, "checked" | "problem">> {
  if (ran.run === null) {
    const why = mine ? ran.stopped : null;
    return { checked: null, problem: why ?? "The check can't run as its owner. They can see why." };
  }
  const { columns: _columns, ...unread } = ran.run;
  const seen = mine ? ran.run : { ...unread, row: null, error: null };
  const problem = await unsent(context, routine, ran);
  return {
    checked: checkRunView(seen, ran.message),
    ...(problem === undefined ? {} : { problem }),
  };
}

/** Looks at the check now, and does the routine's own work when it is true. */
async function checkThenRun(
  context: Context,
  commands: Commands,
  routine: Routine & Checking,
  mine: boolean,
): Promise<RoutineRunStarted> {
  const { id } = routine;
  const ran = await scheduleOf(context).checkNow(routine, callerFor(context, routine));
  if (ran === "running") {
    throw new CommandError("conflict", "Its check is running now. routine.runs shows its result.");
  }
  const shown = await shownTo(context, routine, mine, ran);
  if (ran.id !== undefined && ran.run?.outcome === "true" && doesWork(routine)) {
    return { ...(await runRoutineNow(context, commands, routine, workKey(id, ran.id))), ...shown };
  }
  return { id, conversation: null, status: "finished", ...shown };
}

export const routineRunCommand = (commands: Commands): Command =>
  defineCommand({
    name: "routine.run",
    description:
      "Runs one of your routines now: in its conversation, or its task without one. One with a check looks at current data first, keeps that run, and goes on, or sends you its message, only when the check is true, even if you were already told. It works on a paused routine too, and leaves it paused. A developer can run anyone's alert, without seeing what it finds. To see what a check finds without keeping or sending anything, use routine.preview.",
    example: { id: "5f0c1c1e-8f0b-4f5e-9a53-0d3c1a0f7b11" },
    input: Type.Object({ id: Type.String() }, { additionalProperties: false }),
    output: RoutineRunStarted,
    effects: "write",
    mcp: "analyst",
    role: "viewer",
    run: async ({ id }, context) => {
      const { routine, mine } = await runnable(context, id);
      refuseMoreThanAlerts(context, routine);
      return {
        result: isChecking(routine)
          ? await checkThenRun(context, commands, routine, mine)
          : await runRoutineNow(context, commands, routine),
      };
    },
  });
