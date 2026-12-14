// What the in-app agent asks before it switches a load's schedule, changes how often it runs, loads
// its history, turns a source off, unpublishes a pipe, deletes a source's data, or removes a key, in
// Dipper's own words (concept/data-stack.md#loading, concept/commands.md). load-writes.test.ts
// covers asking in a chat; these check the words alone.
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

/** What Dipper asks before this one call: its question and what Allow lets through. */
async function askedFor(command: string, input: unknown): Promise<[string, string | undefined][]> {
  const { question, options } = writeQuestion(command, input, {
    title: undefined,
    summary: undefined,
  });
  return Promise.resolve([[question, options[0]?.description]]);
}

it.each([
  [
    true,
    "Switch on the schedule shop_orders_refresh_schedule of shop_orders_load?",
    "Only this switch changes. Pauses and exceptions still apply. Audits wait while the refresh is off. Takes effect straight away.",
  ],
  [
    false,
    "Switch off the schedule shop_orders_refresh_schedule of shop_orders_load?",
    "This stops future starts, not queued or running work. Audits wait while the refresh is off. Disabling an audit can leave older data uncorrected. Takes effect straight away.",
  ],
])(
  "asks before it switches a schedule (on %s), naming the schedule and the load",
  async (on, question, allowing) => {
    const input = { load: "shop_orders_load", schedule: "shop_orders_refresh_schedule", on };
    expect(await askedFor("load.schedule", input)).toEqual([[question, allowing]]);
  },
);

it("asks before it changes how often a load runs, naming the load, the cadence, and the commit", async () => {
  const input = {
    load: "shop_orders_load",
    schedule: "shop_orders_refresh_schedule",
    cadence: "every_15_minutes",
  };
  expect(await askedFor("load.cadence.set", input)).toEqual([
    [
      "Run shop_orders_load every 15 minutes, on the schedule shop_orders_refresh_schedule?",
      "Dipper commits the change to client.yaml as you, then Dagster loads it again. Whether the schedule is on stays as it was. Takes effect straight away.",
    ],
  ]);
});

it("asks once for the exact schedules in a reviewed batch, including its effect", async () => {
  const changes = [
    { load: "orders_load", schedule: "orders_refresh", skipNext: true },
    { load: "items_load", schedule: "items_refresh", shiftMinutes: 30 },
  ];
  const [[question, allowing] = []] = await askedFor("load.schedule.apply", {
    changes,
    version: "review",
  });
  expect(question).toContain("orders_refresh");
  expect(question).toContain("items_refresh");
  expect(allowing).toContain("one commit");
});

it("confirms an earlier history start separately from starting a backfill", async () => {
  const input = { load: "shop_orders_load", from: "2026-01-01" };
  expect(await askedFor("load.history.extend", input)).toEqual([
    [
      "Move the history start for shop_orders_load back to 2026-01-01?",
      "Older days become available to load. This does not start a backfill, delete data, or change any schedule.",
    ],
  ]);
});

it("asks before it loads a load's history, naming the days and that the schedule waits", async () => {
  const input = { load: "shop_orders_load", from: "2026-01-01", to: "2026-03-31" };
  expect(await askedFor("load.history.start", input)).toEqual([
    [
      "Load the history of shop_orders_load from 2026-01-01 to 2026-03-31?",
      "Days already loaded are left out. Dagster loads the rest a few days a run, and the runs wait their turn. The load's schedule skips its refreshes until it ends. Stopping it keeps the days loaded so far. Takes effect straight away.",
    ],
  ]);
});

it("asks before it stops a history load, saying the days loaded stay", async () => {
  expect(await askedFor("load.history.cancel", { id: "abcdefgh" })).toEqual([
    [
      "Stop the history load abcdefgh?",
      "Dagster starts no more of its runs and stops those queued or running. Days it already loaded stay loaded. Takes effect straight away.",
    ],
  ]);
});

it("asks before it turns a source off, saying what stops and what stays", async () => {
  const input = { source: "bigquery", connection: "vendor" };
  expect(await askedFor("source.remove", input)).toEqual([
    [
      "Turn off bigquery.vendor?",
      "Dipper takes it out of client.yaml as you, then Dagster loads it again. Its load and schedule stop, and its cleaned tables stop updating. The data it loaded stays, and so does its key.",
    ],
  ]);
});

it("asks before it adds or removes a source's table, or deletes its rows, naming the source", async () => {
  const place = { source: "google_sheets", connection: "catalog", table: "prices" };
  const tab = { ...place, settings: { spreadsheet_id: "1AbC", tab_id: 77 } };
  expect(await askedFor("source.table.add", tab)).toEqual([
    [
      "Load the table prices of google_sheets.catalog?",
      "Dipper adds the table to the source in client.yaml as you, with the settings shown, then Dagster loads the client again. A setting that says how the table is kept can't be changed later. Nothing loads until its load next runs.",
    ],
  ]);
  expect(await askedFor("source.table.data.remove", place)).toEqual([
    [
      "Delete the rows the table prices of google_sheets.catalog loaded? It can't be undone.",
      "Dipper starts the job that deletes the removed table, with every row and kept copy in it. The source's other tables are untouched.",
    ],
  ]);
  const orders = { source: "bigquery", connection: "vendor", table: "orders" };
  expect(await askedFor("source.table.remove", orders)).toEqual([
    [
      "Stop loading the table orders of bigquery.vendor?",
      "Dipper takes the table out of client.yaml and out of what dbt was told, in one commit as you, then Dagster loads the client again. The rows it already loaded stay in the warehouse.",
    ],
  ]);
});

it("asks before it unpublishes a pipe, saying what stops and what stays", async () => {
  expect(await askedFor("source.pipe.remove", { pipe: "helpdesk" })).toEqual([
    [
      "Unpublish the pipe helpdesk?",
      "Dipper deletes its file, its Python, and its note of tables for dbt, and takes it out of client.yaml, in one commit as you, then Dagster loads the client again. Its load and schedule stop. The data it loaded stays, and so does its key.",
    ],
  ]);
});

it("asks before it deletes a source's data, naming what goes and saying it can't be undone", async () => {
  const input = { source: "bigquery", connection: "vendor" };
  expect(await askedFor("source.data.remove", input)).toEqual([
    [
      "Delete the data bigquery.vendor loaded?",
      "Pipelines deletes its raw tables, its cleaned tables, its record of where it stopped, and its freshness. It can't be undone: turned on again, it loads from the start, as far back as the tool still has its data. Its key stays.",
    ],
  ]);
});

it("asks before it removes a source's key, saying it can't be undone", async () => {
  expect(await askedFor("source.key.remove", { source: "klaviyo" })).toEqual([
    [
      "Remove the key for klaviyo?",
      "Dipper deletes it from Pipelines' settings, for every source that reads the same file. It can't be undone: to turn such a source on again, enter the key again in its form.",
    ],
  ]);
});

it("asks before it declares raw tables for dbt, naming the tables in pii and keeping others", async () => {
  const load = "google_sheets_planning_daily_targets_load";
  expect(await askedFor("source.declare", { load, pii: { daily_targets: [] } })).toEqual([
    [
      "Tell dbt about the raw table daily_targets?",
      "Dipper commits a note of this table and its columns to the client repo as you, marking the columns you said hold personal data and keeping any other declared tables as they are, so a dbt model can read it. Nothing is loaded or built.",
    ],
  ]);
  expect(
    await askedFor("source.declare", { load, pii: { daily_targets: [], promo_dates: [] } }),
  ).toEqual([
    [
      "Tell dbt about the raw tables daily_targets and promo_dates?",
      "Dipper commits a note of these tables and their columns to the client repo as you, marking the columns you said hold personal data and keeping any other declared tables as they are, so a dbt model can read them. Nothing is loaded or built.",
    ],
  ]);
  expect(await askedFor("source.declare", { load, pii: {} })).toEqual([
    [
      `Tell dbt about the tables ${load} loaded?`,
      "Dipper commits a note of these tables and their columns to the client repo as you, marking the columns you said hold personal data and keeping any other declared tables as they are, so a dbt model can read them. Nothing is loaded or built.",
    ],
  ]);
});
