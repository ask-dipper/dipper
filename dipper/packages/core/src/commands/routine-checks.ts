// What a routine's check finds (concept/alerts.md): the query one starts from, a try on current data,
// and routine.run, which looks at the check first. A check's row holds data its owner's groups may
// see, so it is the owner's alone.
import Type from "typebox";
import { hasRole } from "../access/access.ts";
import { personOf } from "../access/person.ts";
import { InputValues } from "../apps/inputs.ts";
import { appToRead } from "../apps/drafts/draft.ts";
import { AppId, Name, nameInWords } from "@dipper/contracts";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { formatOf, titleOf } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";
import { readData, runCheck } from "../routines/checks/check.ts";
import { checkReadsOf } from "../routines/checks/from-dataset.ts";
import {
  CheckCondition,
  CheckReads,
  CheckStart,
  Finding,
  type CheckData,
  type CheckQuery,
  type CheckResult,
} from "../routines/checks/schema.ts";
import { checkSql } from "../routines/checks/settings.ts";
import { refuseMoreThanAlerts } from "../routines/calls.ts";
import { workKey } from "../routines/due.ts";
import { checkRunView } from "../routines/history.ts";
import { ownedRoutine, routinesOf } from "../routines/lifecycle.ts";
import { emailOff } from "../routines/email.ts";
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
    "Runs a check on current data, as you, and says whether it is true now, with the row it returned. Give one of your routines by id, or a query, or data from routine.from_dataset, with a preset, sql or newData to try before making one. Nothing is saved or sent.",
  input: Type.Object(
    {
      id: Type.Optional(Type.String({ description: "One of your routines that has a check." })),
      ...CheckReads,
      ...CheckCondition,
    },
    { additionalProperties: false },
  ),
  output: Finding,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ id, query, data, ...condition }, context) => {
    const reading = query !== undefined || data !== undefined;
    const sql = reading ? checkSql({ query, data }, condition) : undefined;
    if (id === undefined && sql !== undefined) {
      return runCheck(context, { query, data, sql, newData: condition.newData });
    }
    const only = !reading && Object.keys(condition).length === 0;
    if (id !== undefined && only) {
      const { check } = await ownedRoutine(context, id, "run its check");
      if (!check) {
        throw new CommandError("invalid_input", "This routine has no check to preview.");
      }
      return runCheck(context, check);
    }
    throw new CommandError(
      "invalid_input",
      "Give a routine's id, or a query or data with a preset, sql or newData, not both.",
    );
  },
});

/** The query's measures as the model titles them. */
async function startOnQuery(context: Context, query: CheckQuery): Promise<CheckStart> {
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
  return { query, measures };
}

/** A column a preset's SQL can name without quotes. */
const PLAIN_COLUMN = /^[a-z_][\w.]*$/iu;

/** The data's numbers a preset can watch, which only a run can say. A preset reads one row. */
async function startOnData(context: Context, data: CheckData): Promise<CheckStart> {
  const { columns, rows, truncated } = await readData(context, data);
  if (rows.length !== 1) {
    const count = `${truncated ? "more than " : ""}${rows.length.toLocaleString("en-US")}`;
    const noPreset = `${data.dataset} has ${count} rows now, and a threshold watches one number. Write the condition as sql, such as the newest row or any row past a limit.`;
    return { data, measures: [], noPreset };
  }
  const measures = columns
    .filter(({ name, type }) => type === "number" && PLAIN_COLUMN.test(name))
    .map((column) => ({
      name: column.name,
      title: column.title === column.name ? nameInWords(column.name) : column.title,
      ...(column.format === undefined ? {} : { format: column.format }),
    }));
  return measures.length > 0
    ? { data, measures }
    : {
        ...{ data, measures },
        noPreset: `${data.dataset} has no number for a threshold to watch. Write the condition as sql.`,
      };
}

export const routineFromDataset = defineCommand({
  name: "routine.from_dataset",
  description:
    "Works out what a check on one of an app's datasets reads, with the input values given. A Cube dataset gives a query: its measures without its grouping, so it returns one number for the period. One that SQL or a saved function works out, such as a forecast, gives data: a copy of it and all it reads, so a later change to the app doesn't change the check. Dates stay relative, such as the last 7 completed days. Pass the query or the data to routine.preview, and to routine.create in check.",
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
    const reads = checkReadsOf(app, dataset, inputs, context.weekStart);
    const off = emailOff(context);
    const start =
      "data" in reads
        ? await startOnData(context, reads.data)
        : await startOnQuery(context, reads.query);
    return { result: { ...start, ...(off === undefined ? {} : { emailOff: off }) } };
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

/** What the check came to, as the person may see it: only its owner sees what it read. */
function shownTo(mine: boolean, ran: CheckResult): Pick<RoutineRunStarted, "checked" | "problem"> {
  if (ran.run === null) {
    const why = mine ? ran.stopped : null;
    return { checked: null, problem: why ?? "The check can't run as its owner. They can see why." };
  }
  const { columns: _columns, ...unread } = ran.run;
  const seen = mine ? ran.run : { ...unread, row: null, error: null };
  const problem = ran.run.unsent;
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
  const shown = shownTo(mine, ran);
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
