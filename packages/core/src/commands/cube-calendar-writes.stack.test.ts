// The calendar cube against the real Cube in the local stack (compose.yaml): two of Acme's cubes
// read through it in one view give the numbers each gives alone by its own date, and a cube dated
// by a plain day joins it with no conversion. `pnpm test:stack` starts the stack first. Each test
// removes what it published.
import { Value } from "typebox/value";
import { expect, it, onTestFinished } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { QueryResult, type QueryInput } from "../cube/schema.ts";
import type { CubeDraft } from "../cubes/draft.ts";
import { runCommand } from "../registry.ts";

const config = readTestStack();
const DEV = "dev@acme.com";
const RANGE: [string, string] = ["2026-01-01", "2026-09-30"];
const DAYS = 273;

async function run(command: string, input: unknown) {
  return runCommand(
    command,
    input,
    await contextFor(config, DEV, { name: "cli", via: "process", scope: "write" }),
  );
}

/** The measure's value on each day of the range, by the day's date, as grouped by `date`. */
async function byDay(measure: string, date: string): Promise<Map<string, number>> {
  const query: QueryInput = {
    measures: [measure],
    timeDimensions: [{ dimension: date, granularity: "day", dateRange: RANGE }],
    limit: 1000,
  };
  const result = await run("query.run", query);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  const { rows } = Value.Parse(QueryResult, result.result);
  return new Map(
    rows.map((row) => [String(row[`${date}.day`]).slice(0, 10), Number(row[measure] ?? 0)]),
  );
}

/** The days whose values differ by more than a rounding's worth, or that only one side has. */
function differing(left: Map<string, number>, right: Map<string, number>): string[] {
  return [...new Set([...left.keys(), ...right.keys()])].filter((day) => {
    const [a, b] = [left.get(day), right.get(day)];
    if (a === undefined || b === undefined) {
      return true;
    }
    return Math.abs(a - b) > 0.005 * Math.max(Math.abs(a), Math.abs(b));
  });
}

it("reads sales and paid ads through the calendar with each cube's own daily numbers", async () => {
  const view = "stack_test_calendar";
  const definition = {
    name: view,
    title: "Stack test calendar",
    description: "Net revenue and ad spend by day.",
    groups: ["everyone"],
    paths: [
      { path: "sales", fields: [{ name: "net_revenue" }] },
      { path: "paid_ads", fields: [{ name: "spend" }] },
      { path: "calendar", fields: [{ name: "day" }, { name: "day_of_week" }] },
    ],
    multi_fact: {},
  };
  onTestFinished(async () => {
    await run("cube.view.remove", { view });
    await run("draft.discard", { kind: "cube.view", name: view });
  });
  expect(await run("cube.view.draft", { ...definition, version: 0 })).toMatchObject({
    ok: true,
  });
  expect(await run("draft.publish", { kind: "cube.view", name: view, version: 1 })).toMatchObject({
    ok: true,
    result: { file: `model/views/${view}.yml` },
  });

  const revenue = await byDay(`${view}.net_revenue`, `${view}.day`);
  const spend = await byDay(`${view}.spend`, `${view}.day`);
  expect(revenue.size).toBe(DAYS);
  expect(spend.size).toBe(DAYS);
  expect(differing(revenue, await byDay("sales.net_revenue", "sales.happened_at"))).toEqual([]);
  expect(differing(spend, await byDay("paid_ads.spend", "paid_ads.report_date"))).toEqual([]);

  const weekdays = await run("query.run", {
    measures: [`${view}.net_revenue`, `${view}.spend`],
    dimensions: [`${view}.day_of_week`],
    timeDimensions: [{ dimension: `${view}.day`, dateRange: RANGE }],
  });
  if (!weekdays.ok) {
    throw new Error(weekdays.error.message);
  }
  const names = Value.Parse(QueryResult, weekdays.result).rows.map(
    (row) => row[`${view}.day_of_week`],
  );
  expect(names.map(String).toSorted((a, b) => a.localeCompare(b))).toEqual([
    "Friday",
    "Monday",
    "Saturday",
    "Sunday",
    "Thursday",
    "Tuesday",
    "Wednesday",
  ]);
}, 120_000);

it("joins a cube dated by a plain day to the calendar on that day", async () => {
  const name = "stack_test_ad_days";
  const draft = {
    mart: "fct_paid_ads_daily",
    name,
    title: "Stack test ad days",
    description: "One row per ad and day, for the stack test.",
    date: "report_day",
    dimensions: [{ column: "report_day", title: "Stack test report day", type: "time" }],
    metrics: [
      {
        title: "Stack test spend",
        description: "Ad spend, for the stack test.",
        type: "sum",
        sql: "spend",
        format: "currency",
        better: "lower",
      },
    ],
    groups: ["everyone"],
  } satisfies CubeDraft;
  onTestFinished(async () => {
    await run("cube.remove", { cube: name });
    await run("draft.discard", { kind: "cube", name });
  });
  expect(await run("cube.draft", draft)).toMatchObject({ ok: true });
  const published = await run("draft.publish", { kind: "cube", name });
  expect(published).toMatchObject({ ok: true });
  // dbt types report_day as a date, so the join compares the day itself.
  expect(JSON.stringify(published)).toContain("{CUBE}.report_day = {calendar}.date_key");

  const spend = `${name}.stack_test_spend`;
  const own = await byDay(spend, `${name}.report_day`);
  expect(own.size).toBe(DAYS);
  expect(differing(await byDay(spend, "calendar.day"), own)).toEqual([]);
  expect(differing(own, await byDay("paid_ads.spend", "paid_ads.report_date"))).toEqual([]);
}, 120_000);
