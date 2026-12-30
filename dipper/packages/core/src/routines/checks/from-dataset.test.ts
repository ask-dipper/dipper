// A check on a dataset that SQL or a saved function works out (concept/alerts.md#from-a-component):
// what it copies from the app, what it finds, and what its message may say.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../../command.ts";
import { functionSandbox, returnedFixture } from "../../functions/fixtures.ts";
import { memoryWork } from "../../kernel/store.ts";
import { runCommand } from "../../registry.ts";
import { clientRepo } from "../../test/client-repo.ts";
import { cubeReply } from "../../test/fake-cube.ts";
import { salesCube } from "../../test/drafts-repo.ts";
import { answer } from "../../test/result.ts";
import { withRuns } from "../history.ts";
import { alertRoutine } from "../scenario.ts";
import { RoutineView } from "../schema.ts";
import { memoryRoutines } from "../store.ts";
import { writeMessage } from "./message.ts";
import { runRoutineCheck, type AlertMessage } from "./run.ts";
import { CheckStart, Finding } from "./schema.ts";

const APP = `id: sales
title: Sales
owner: li@acme.com
access: { visibility: workspace }
inputs:
  range: { type: date_range, locked: true, default: { operator: in_last, count: 7, unit: day, completed: true, compare: previous_period } }
  goal: { type: number, default: 100 }
  unused: { type: number }
datasets:
  totals:
    measures: [orders.count, orders.cogs]
    timeDimension: { dimension: orders.ordered_at, dateRange: $range }
    compare: true
  other: { measures: [orders.count] }
  score:
    source: derived
    sql: "SELECT orders_count / $goal AS share_of_goal, 'all' AS label FROM totals"
    compare: true
  many: { source: derived, sql: "SELECT orders_count FROM totals UNION ALL SELECT 1 FROM totals" }
  forecast: { source: function, function: workspace.forecast, tables: { data: score }, how: Projects the share. }
layout: []
`;
const FORECAST = `"""Forecast."""
def run(data: pd.DataFrame): ...
`;
const TIME = "orders.ordered_at";
const schedule = "0 9 * * *";
const totals = cubeReply([{ "orders.count": "42", "orders.cogs": "7" }], {
  measures: { "orders.count": "Orders", "orders.cogs": "Costs" },
});

const fake = salesCube();
let context: Context;

beforeEach(async () => {
  const repoDir = await clientRepo(false, APP);
  await mkdir(join(repoDir, "functions"));
  await writeFile(join(repoDir, "functions", "forecast.py"), FORECAST);
  const members = [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.cogs", kind: "measure", type: "number" },
    { name: TIME, kind: "dimension", type: "time" },
  ] as const;
  fake.members.set("everyone", [...members]);
  fake.members.set("finance", [...members]);
  context = {
    ...fake.as("li@acme.com", repoDir),
    routines: withRuns(memoryRoutines(), memoryWork()),
    sandbox: functionSandbox(() => ({
      ...returnedFixture(),
      tables: {
        forecast: {
          columns: [{ name: "expected", title: "expected", type: "number" }],
          rows: [{ expected: 0.3 }],
        },
      },
    })),
  };
});

const from = async (dataset: string, inputs = {}) => {
  fake.replies.push(totals);
  return answer(
    CheckStart,
    await runCommand("routine.from_dataset", { app: "sales", dataset, inputs }, context),
  );
};

describe("a check on a dataset SQL works out", () => {
  it("copies only what the dataset reads, with the page's values and dates that still move", async () => {
    const { data, query, measures, noPreset } = await from("score", { goal: 50 });
    expect(query).toBeUndefined();
    expect(noPreset).toBeUndefined();
    expect(measures).toEqual([{ name: "share_of_goal", title: "Share of goal" }]);
    expect(Object.keys(data?.datasets ?? {})).toEqual(["totals", "score"]);
    expect(data?.inputs).toEqual({
      range: {
        type: "date_range",
        default: { operator: "in_last", count: 7, unit: "day", completed: true },
      },
      goal: { type: "number", default: 50 },
    });
    // An alert checks one period.
    expect(JSON.stringify(data)).not.toContain("compare");
  });

  it("previews, saves and names a preset on one of its columns", async () => {
    const { data } = await from("score");
    const preset = { measure: "share_of_goal", comparison: "below", threshold: 0.5 } as const;
    fake.replies.push(totals);
    const found = answer(Finding, await runCommand("routine.preview", { data, preset }, context));
    expect(found).toMatchObject({ triggered: true, row: { value: 0.42, threshold: 0.5 } });
    fake.replies.push(totals);
    const made = answer(
      RoutineView,
      await runCommand("routine.create", { check: { data, preset }, schedule }, context),
    );
    expect(made).toMatchObject({
      name: "Share of goal falls below 0.5",
      checkInWords: "Share of goal falls below 0.5",
      check: { data: { dataset: "score" } },
    });
  });

  it("asks for SQL where the dataset has several rows", async () => {
    const { data, measures, noPreset } = await from("many");
    expect(measures).toEqual([]);
    expect(noPreset).toContain("2 rows");
    fake.replies.push(totals);
    const sql =
      "SELECT max(orders_count) AS value, max(orders_count) > 40 AS triggered FROM result";
    const found = answer(Finding, await runCommand("routine.preview", { data, sql }, context));
    expect(found).toMatchObject({ triggered: true, row: { value: 42 } });
  });

  it("takes a query or data, never both and never neither", async () => {
    const { data } = await from("score");
    const query = { measures: ["orders.count"] };
    const sql = "SELECT true AS triggered";
    for (const reads of [{ query, data }, {}]) {
      expect(
        await runCommand("routine.create", { check: { ...reads, sql }, schedule }, context),
      ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
  });

  it("changes from a query to data and back", async () => {
    const { data } = await from("score");
    const sql = "SELECT count(*) AS value, true AS triggered FROM result";
    const query = { measures: ["orders.count"] };
    fake.replies.push(totals, totals, totals);
    const { id } = answer(
      RoutineView,
      await runCommand("routine.create", { check: { query, sql }, schedule, name: "A" }, context),
    );
    const onData = await runCommand("routine.update", { id, check: { data } }, context);
    expect(answer(RoutineView, onData).check).not.toHaveProperty("query");
    const onQuery = await runCommand("routine.update", { id, check: { query } }, context);
    expect(answer(RoutineView, onQuery).check).not.toHaveProperty("data");
  });
});

describe("a check on a dataset a function works out", () => {
  it("finds its rows, and says they aren't governed", async () => {
    const { data, measures } = await from("forecast");
    expect(measures).toEqual([{ name: "expected", title: "Expected" }]);
    const preset = { measure: "expected", comparison: "below", threshold: 1 } as const;
    fake.replies.push(totals);
    const found = answer(Finding, await runCommand("routine.preview", { data, preset }, context));
    expect(found).toMatchObject({
      triggered: true,
      row: { value: 0.3 },
      ungoverned: { how: ["Projects the share."] },
    });
    const alert = { ...{ id: "a", owner: "li@acme.com", name: "Low" }, note: null, app: null };
    const { text } = writeMessage(
      {
        ...{ kind: "triggered", check: found, asOf: null },
        alert: { ...alert, channel: "inbox", state: "active" },
      },
      { timezone: "America/New_York" },
    );
    expect(text).toContain("Threshold: 1\nCustom calculation. Projects the share.");
  });

  it("counts as a use of the function, which can't be removed then", async () => {
    const { data } = await from("forecast");
    fake.replies.push(totals);
    const sql = "SELECT count(*) > 5 AS triggered FROM result";
    const check = { data, sql };
    await runCommand("routine.create", { check, schedule, name: "Low share" }, context);
    const used = await runCommand("function.get", { name: "workspace.forecast" }, context);
    expect(used).toMatchObject({
      result: { usedBy: ["the app sales", 'li@acme.com\'s routine "Low share"'] },
    });
  });
});

it("keeps personal data out of a message, however far down the check reads it", async () => {
  const { data } = await from("score");
  const seen = [
    { name: "orders.cogs", kind: "measure", type: "number", meta: { pii: true } },
    { name: "orders.count", kind: "measure", type: "number" },
    { name: TIME, kind: "dimension", type: "time" },
  ] as const;
  fake.members.set("everyone", [...seen]);
  fake.members.set("finance", [...seen]);
  const sql = "SELECT share_of_goal AS value, true AS triggered FROM result";
  const { check, ...alert } = alertRoutine("a", "li@acme.com", "2026-11-17T14:00:00.000Z");
  const { query: _query, ...settings } = check;
  const routine = { ...alert, check: { ...settings, ...(data && { data }), sql } };
  const work = memoryWork();
  const store = withRuns(memoryRoutines(), work);
  await store.create(routine);
  // Even an owner who may see personal data gets none of it in a message.
  const owner = { ...context, person: { ...context.person, scopes: ["pii"] } };
  const sent: AlertMessage[] = [];
  fake.replies.push(totals);
  const { run, stopped } = await runRoutineCheck(
    {
      store,
      work,
      settings: async () =>
        Promise.resolve({
          timezone: "America/New_York",
          quiet: undefined,
          failures: { intraday: 3, daily: 2, pauseAfterDays: 7 },
        }),
      contextOf: async () => Promise.resolve(owner),
      deliver: async (message) => {
        sent.push(message);
        return Promise.resolve(undefined);
      },
      report: (error) => {
        throw error;
      },
      at: new Date("2026-11-18T14:00:00.000Z"),
      run: "r1",
    },
    routine,
  );
  expect(stopped).toBeNull();
  expect(run).toMatchObject({ outcome: "true", sent: true });
  expect(sent).toMatchObject([{ kind: "triggered", check: "withheld" }]);
});
