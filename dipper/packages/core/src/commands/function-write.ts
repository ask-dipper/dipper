// function.write (concept/functions.md#writing-a-result): runs a function and saves a table it
// returns in the warehouse, such as a score for each customer. Dipper can't write there itself, so
// it leaves the rows in a folder and starts the load of Dipper Connectors that reads them.
import Type, { type Static } from "typebox";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { said } from "../failure-words.ts";
import { leaveResult, written, WRITTEN_TYPES } from "../functions/results-folder.ts";
import {
  FunctionWriteInput,
  StartedFunction,
  WRITE,
  type FunctionResult,
} from "../functions/schema.ts";
import { actor, loadsOf } from "../loads/guard.ts";
import { LoadStarted } from "../loads/runner.ts";
import { withWaiting } from "../loads/waiting.ts";
import { RESULTS_DATASET, RESULTS_JOB } from "../toolkit/connector-jobs.ts";
import { runDry, type RunCommand } from "./function-run.ts";
import { runApart, runsApart } from "./run-apart.ts";

const WrittenResult = Type.Object({
  function: Type.String(),
  table: Type.String({ description: "The table in the warehouse, with its schema." }),
  columns: Type.Array(Type.Object({ name: Type.String(), type: Type.Enum([...WRITTEN_TYPES]) }), {
    description: "The table's columns as the warehouse has them.",
  }),
  rows: Type.Integer({ description: "How many rows the load writes." }),
  warnings: Type.Array(Type.String(), { description: "What the function warned of." }),
  run: LoadStarted.properties.run,
});

/** Refuses before the function runs where Dagster has no load to read its result. */
async function checkLoad(context: Context): Promise<void> {
  const loads = await loadsOf(context).list(context.signal, RESULTS_JOB);
  if (!loads.some(({ name }) => name === RESULTS_JOB)) {
    throw new CommandError(
      "not_set_up",
      `Dipper Connectors has no ${RESULTS_JOB} job here. Upgrade it, and set FUNCTION_RESULTS_HOST_DIR to the folder Dipper leaves results in.`,
    );
  }
}

/** The one table to write, by the name the function gives it. */
function tableOf({ tables, function: name }: FunctionResult, asked: string | undefined) {
  const names = Object.keys(tables);
  const [only] = names;
  const chosen = asked ?? (names.length === 1 ? only : undefined);
  const table = chosen !== undefined && Object.hasOwn(tables, chosen) ? tables[chosen] : undefined;
  if (table !== undefined) {
    return table;
  }
  throw new CommandError(
    "invalid_input",
    names.length === 0
      ? `${name} returned no table, so there is nothing to write.`
      : `Say in result which table to write. ${name} returned ${names.join(", ")}.`,
  );
}

async function write(
  run: RunCommand,
  context: Context,
  { table, result: asked, ...input }: FunctionWriteInput,
): Promise<{ readonly result: Static<typeof WrittenResult>; readonly asOf: string | null }> {
  const resultsDir = required(context.resultsDir, said("noResults"));
  await checkLoad(context);
  const { result, asOf } = await runDry(run, context, input, { whole: true });
  if (result.changes !== undefined) {
    throw new CommandError(
      "invalid_input",
      `${input.name} makes changes in another tool, which function.apply does. Put what works out the table in a function of its own.`,
    );
  }
  const found = tableOf(result, asked);
  if (found.truncated) {
    throw new CommandError(
      "invalid_input",
      "The table has more than 200,000 rows, the most a function can write. Nothing was written.",
    );
  }
  const { columns, rows } = written(found);
  // Once it was told to end, it may be starting over.
  context.functionRun?.signal.throwIfAborted();
  await context.beforeEffect?.();
  const id = await leaveResult(resultsDir, { columns, rows });
  // When this fails, Dagster may still have taken the launch, so the file stays for its day.
  const started = await loadsOf(context).start({
    load: RESULTS_JOB,
    settings: { table, result: id },
    tags: actor(context),
  });
  return {
    result: {
      function: input.name,
      table: `${RESULTS_DATASET}.${table}`,
      columns: [...columns],
      rows: rows.length,
      warnings: result.warnings,
      run: await withWaiting(context, started).catch(() => started),
    },
    asOf,
  };
}

export const functionWrite = (commands: Commands): Command =>
  defineCommand({
    name: WRITE,
    description:
      "Runs a saved function and writes a table it returns to the warehouse, such as a churn score for each customer, as raw_functions.<table>. Each write replaces the whole table. Takes what function.run takes, and writes up to 200,000 rows. Nothing is written when the function returns no rows, or when a column's type is other than before. Returns the table's columns, how many rows it has, and the load's run, which the rows are in the warehouse after. When the function takes longer than 20 seconds it gives the function's own run instead, and the load starts once that ends.",
    guidance:
      "Use when a function's result should be a table, to use in metrics, models and other functions. Run it with function.run first and show a few rows. Key people by an ID, never an email or a phone number. The first time, once the load has succeeded: declare the table with source.declare, giving the load function_results_load, then add a dbt model over it and a cube or metric, as for any raw table. Later writes need none of that. To keep it current, make a routine whose task is command:function.write. Never write one table from two functions.",
    input: FunctionWriteInput,
    output: Type.Union([WrittenResult, StartedFunction]),
    starts: "run",
    effects: "write",
    mcp: "developer",
    role: "developer",
    example: {
      name: "workspace.churn_score",
      tables: { data: { query: { dimensions: ["customers.customer_id"] } } },
      table: "churn_scores",
    },
    run: async (input, context) => {
      if (runsApart(context)) {
        required(context.resultsDir, said("noResults"));
        await checkLoad(context);
        return runApart(context, commands, { command: WRITE, input }, WrittenResult);
      }
      return write(commands.run, context, input);
    },
  });
