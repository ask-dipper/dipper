import { presetSql, COMPARISONS } from "../alerts/preset.ts";
import { runCheck, type Check } from "../alerts/check.ts";
import type { CheckResult } from "../alerts/schema.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { getExample } from "./examples.ts";
import type { ExamplePlan, ExampleView, Condition } from "./example-schema.ts";
import type { Launch, Versioned } from "./share-schema.ts";

function grouped(condition: Condition, split: string) {
  const measure = condition.measure.replaceAll(".", "_");
  const group = split.replaceAll(".", "_");
  const match = `${measure} ${COMPARISONS[condition.comparison].operator} ${String(condition.threshold)}`;
  return `SELECT count(*) > 0 AS triggered, coalesce(max(total_matches),0) AS matches,
 string_agg(CAST(${group} AS VARCHAR), ', ' ORDER BY ${measure}) AS items
 FROM (SELECT ${measure}, ${group}, count(*) OVER () AS total_matches FROM result WHERE ${match} ORDER BY ${measure}, ${group} LIMIT 25)`;
}
function alertCheck(condition: Condition): Check {
  const { measure, period, split } = condition;
  return {
    query: {
      measures: [measure],
      ...(split === undefined ? {} : { dimensions: [split] }),
      ...(period
        ? {
            dates: {
              dimension: period.dimension,
              range: { operator: "in_last", count: period.days, unit: "day", completed: true },
            },
          }
        : {}),
    },
    sql: split === undefined ? presetSql(condition) : grouped(condition, split),
  };
}

async function selected(ctx: Context, input: Versioned): Promise<ExampleView> {
  const view = await getExample(ctx, input.id);
  if (view.version !== input.version) {
    throw new CommandError("conflict", "Review the current version of this example first.");
  }
  if (!view.ready) {
    throw new CommandError(
      "restricted",
      "This example needs data you can’t currently read. Ask a developer to check.",
    );
  }
  return view;
}
export async function examplePlan(ctx: Context, input: Versioned): Promise<ExamplePlan> {
  const { title: name, schedule, prompt, condition } = await selected(ctx, input);
  if (condition) {
    return { command: "alert.create", input: { name, schedule, ...alertCheck(condition) } };
  }
  if (prompt !== undefined) {
    return { command: "routine.create", input: { name, schedule, prompt } };
  }
  throw new CommandError("invalid_input", "Choose a routine or alert example.");
}
export async function tryRoutine(ctx: Context, input: Versioned): Promise<Launch> {
  const { id, version, prompt } = await selected(ctx, input);
  if (prompt === undefined) {
    throw new CommandError(
      "invalid_input",
      "Use example.check to preview an alert without activating it.",
    );
  }
  return { id, version, text: prompt };
}
export async function tryAlert(
  ctx: Context,
  input: Versioned,
): Promise<{ readonly result: CheckResult; readonly asOf: string | null }> {
  const { condition } = await selected(ctx, input);
  if (!condition) {
    throw new CommandError("invalid_input", "Choose an alert example.");
  }
  return runCheck(ctx, alertCheck(condition));
}
