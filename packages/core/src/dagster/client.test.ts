// The Dagster client against a fake Dagster that answers with replies recorded from a real one
// (Dagster 1.13.28, over a small made-up repository shaped like the pipelines toolkit's jobs).
import { writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { clientRepoWith, contextIn } from "../commands/client-repo.ts";
import { runCommand } from "../registry.ts";
import { pipelineDropJobs } from "../sources/library.ts";
import { contractWithoutConnectors, setUp } from "../test/sources.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { NON_LOAD_JOB_NAMES } from "../loads/pipelines-jobs.ts";
import { dagsterDrops, dagsterLoads, dagsterPorts } from "./client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "./fake.ts";
import historyListing from "./fixtures/history-listing.json" with { type: "json" };
import listing from "./fixtures/listing.json" with { type: "json" };
import scheduleRuns from "./fixtures/listing-schedule-runs.json" with { type: "json" };
import listingCheck from "./fixtures/listing-dbt-check.json" with { type: "json" };
import reloadFailed from "./fixtures/reload-failed.json" with { type: "json" };
import reloadMissing from "./fixtures/reload-missing.json" with { type: "json" };
import reloaded from "./fixtures/reloaded.json" with { type: "json" };
import started from "./fixtures/started.json" with { type: "json" };

let dagster: FakeDagster;

beforeEach(async () => {
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

const tags = { "dipper/started-by": "li@acme.com", "dipper/surface": "cli" };

/** dbt_check's listing as a drop job of Pipelines', which takes a name the same way. */
function dropListing(job: string): typeof listingCheck {
  const copy = structuredClone(listingCheck);
  for (const pipeline of copy.data.repositoriesOrError.nodes.flatMap((each) => each.pipelines)) {
    pipeline.name = job;
  }
  return copy;
}

/** A repository with no jobs. */
const empty = { partitionSets: [], pipelines: [] };

describe("locations", () => {
  it("lists every code location once, whether or not it holds a load", async () => {
    const nodes = [
      { name: "__repository__", location: { name: "transformations" }, ...empty },
      { name: "__repository__", location: { name: "ingestion" }, ...empty },
      { name: "other", location: { name: "ingestion" }, ...empty },
    ];
    dagster.replies.push({
      body: { data: { repositoriesOrError: { __typename: "RepositoryConnection", nodes } } },
    });
    expect(await dagsterLoads(dagster.url).locations()).toEqual(["transformations", "ingestion"]);
  });

  it("fails when Dagster can't list them", async () => {
    dagster.replies.push({
      body: { data: { repositoriesOrError: { __typename: "PythonError", message: "boom" } } },
    });
    expect((await rejectionOf(dagsterLoads(dagster.url).locations())).message).toMatch(
      "Dagster couldn't list its code locations.",
    );
  });
});

describe("list", () => {
  it("lists only the jobs tagged as startable, by name", async () => {
    dagster.replies.push({ body: listing });
    const loads = await dagsterLoads(dagster.url).list();
    expect(loads.map((load) => load.name)).toEqual(["mail_profiles_load", "shop_orders_load"]);
    expect(loads.map((load) => load.title)).toEqual(["Mail Profiles", "Shop Orders"]);
    expect(dagster.received).toHaveLength(1);
  });

  it("gives each load its description, its settings, and its last run", async () => {
    dagster.replies.push({ body: listing });
    const [profiles, orders] = await dagsterLoads(dagster.url).list();
    expect(profiles).toMatchObject({
      name: "mail_profiles_load",
      location: "defs.py",
      description: "Load every profile.",
      settings: [],
    });
    expect(orders).toMatchObject({
      description: "Keep raw orders current: refresh from the cursor, or reread a window.",
      lastRun: {
        id: "df4c8974-77d4-4cfd-bb0c-824650d6e330",
        status: "succeeded",
        startedAt: "2026-11-17T04:00:59.080Z",
        endedAt: "2026-11-17T04:01:00.674Z",
      },
    });
    expect(orders?.settings).toEqual([
      {
        name: "end",
        type: "text",
        required: false,
        description: "End of the run. Defaults to now.",
      },
      {
        name: "restart",
        type: "boolean",
        required: false,
        description: "Start over from nothing.",
      },
      { name: "start", type: "text", required: false, description: "Start of a window to reread." },
      {
        name: "workers",
        type: "number",
        required: false,
        description: "Concurrent readers, at least 1.",
      },
    ]);
  });

  it("gives a load the dataset its job's tag names, and none to a job with no such tag", async () => {
    dagster.replies.push({ body: listing });
    const [profiles, orders] = await dagsterLoads(dagster.url).list();
    expect(orders?.dataset).toBe("raw_shop_orders");
    expect(profiles).not.toHaveProperty("dataset");
  });

  it("leaves out a dataset tag that isn't a plain name, which could be an address", async () => {
    const text = JSON.stringify(listing).replace("raw_shop_orders", "snowflake://u:p@acct/db");
    dagster.replies.push({ body: JSON.parse(text) });
    const [, orders] = await dagsterLoads(dagster.url).list();
    expect(orders?.name).toBe("shop_orders_load");
    expect(orders).not.toHaveProperty("dataset");
  });

  it("says which loads keep tables by day: those Dagster has a partition set for", async () => {
    // toy_load keeps two tables by day; whole_load reads its source whole.
    dagster.replies.push({ body: historyListing });
    const loads = await dagsterLoads(dagster.url).list();
    expect(loads.map(({ name, byDay }) => [name, byDay])).toEqual([
      ["solo_load", undefined],
      ["toy_load", true],
      ["whole_load", undefined],
    ]);
    expect(loads[2]).not.toHaveProperty("byDay");
  });

  it("gives the earliest next tick among a load's running schedules as its next run", async () => {
    dagster.replies.push({ body: listing });
    const [, orders] = await dagsterLoads(dagster.url).list();
    // Its hourly schedule ticks at 04:07 and its nightly one at 06:30.
    expect(orders?.nextRunAt).toBe("2026-11-17T04:07:00.000Z");
  });

  it("leaves out google_sheets_tabs, which lists a spreadsheet's tabs and loads nothing", async () => {
    dagster.replies.push({ body: dropListing("google_sheets_tabs") });
    expect(await dagsterLoads(dagster.url).list()).toEqual([]);
  });

  it("leaves out dbt_check, which only draft.check starts", async () => {
    dagster.replies.push({ body: listingCheck });
    const loads = dagsterLoads(dagster.url);
    expect(await loads.list()).toEqual([]);
    expect(
      (await rejectionOf(loads.start({ load: "dbt_check", settings: {}, tags }))).message,
    ).toMatch("There is no load named dbt_check.");
  });

  it.each([...NON_LOAD_JOB_NAMES])(
    "leaves out %s, which only the command that owns it starts",
    async (job) => {
      dagster.replies.push({ body: dropListing(job) });
      expect(await dagsterLoads(dagster.url).list()).toEqual([]);
    },
  );

  it("leaves out an older Pipelines' google_sheets_tab_drop, and won't start it as a load", async () => {
    expect(NON_LOAD_JOB_NAMES.has("google_sheets_tab_drop")).toBe(true);
    dagster.replies.push({ body: dropListing("google_sheets_tab_drop") });
    const loads = dagsterLoads(dagster.url);
    expect(
      (
        await rejectionOf(
          loads.start({
            load: "google_sheets_tab_drop",
            settings: { tab: "catalog.targets" },
            tags,
          }),
        )
      ).message,
    ).toMatch("There is no load named google_sheets_tab_drop.");
  });

  it("excludes a drop job listed only in the client's Pipelines contract", async () => {
    const job = "future_source_drop";
    const { context } = await setUp();
    const { sources } = context;
    if (sources === undefined) {
      throw new Error("Expected a Pipelines contract.");
    }
    await writeFile(
      sources.contract,
      JSON.stringify({ ...contractWithoutConnectors(), drop_jobs: { jobs: { [job]: {} } } }),
    );
    const loads = dagsterLoads(dagster.url, async () => pipelineDropJobs(sources));
    dagster.replies.push({ body: dropListing(job) });
    expect(await runCommand("load.list", {}, { ...context, loads })).toMatchObject({
      ok: true,
      result: { loads: [] },
    });
    expect(await runCommand("load.start", { load: job }, { ...context, loads })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(dagster.received).toHaveLength(1);
  });

  it("gives each load its schedules, each with when it runs in words and whether it is on", async () => {
    dagster.replies.push({ body: listing });
    const [profiles, orders] = await dagsterLoads(dagster.url).list();
    expect(profiles?.schedules).toEqual([
      {
        name: "mail_profiles_refresh_schedule",
        title: "Keep up to date",
        when: "Daily at 6:00 AM",
        cron: "0 6 * * *",
        timeZone: "America/New_York",
        on: false,
      },
    ]);
    expect(orders?.schedules).toEqual([
      {
        name: "shop_orders_lookback_schedule",
        title: "Nightly catch-up",
        description: "Reread the last day of orders.",
        when: "Daily at 1:30 AM",
        cron: "30 1 * * *",
        timeZone: "America/New_York",
        on: true,
        nextRunAt: "2026-11-17T06:30:00.000Z",
      },
      {
        name: "shop_orders_refresh_schedule",
        title: "Keep up to date",
        description: "Bring orders up to date.",
        when: "Every hour at :07",
        cron: "7 * * * *",
        timeZone: "America/New_York",
        on: true,
        nextRunAt: "2026-11-17T04:07:00.000Z",
        cadence: {
          setting: "sources.shop_orders.schedule.refresh",
          allowed: ["every_5_minutes", "every_15_minutes", "hourly", "daily", "weekly"],
          timeSetting: "sources.shop_orders.schedule.at",
        },
      },
    ]);
  });

  it("reads schedule roles and audit time settings, ordering refresh before daily and weekly audits", async () => {
    const base = structuredClone(listing);
    const ordersPipeline = base.data.repositoriesOrError.nodes
      .flatMap((node) => node.pipelines)
      .find((pipeline) => pipeline.name === "shop_orders_load");
    if (ordersPipeline === undefined) {
      throw new Error("listing fixture has no shop_orders_load");
    }
    const baseState = ordersPipeline.schedules[0]?.scheduleState;
    if (baseState === undefined) {
      throw new Error("listing fixture has no scheduleState");
    }
    ordersPipeline.schedules = [
      {
        name: "shop_orders_weekly_audit_schedule",
        cronSchedule: "15 1 * * 0",
        executionTimezone: "America/New_York",
        description: "Weekly audit",
        tags: [
          { key: "analytics/schedule-role", value: "weekly_audit" },
          { key: "analytics/time-setting", value: "sources.shop_orders.schedule.audits.weekly.at" },
        ],
        scheduleState: { ...baseState, status: "STOPPED" },
        futureTicks: { results: [] },
      },
      {
        name: "shop_orders_daily_audit_schedule",
        cronSchedule: "30 6 * * *",
        executionTimezone: "America/New_York",
        description: "Daily audit",
        tags: [
          { key: "analytics/schedule-role", value: "daily_audit" },
          { key: "analytics/time-setting", value: "sources.shop_orders.schedule.audits.daily.at" },
        ],
        scheduleState: { ...baseState, status: "RUNNING" },
        futureTicks: { results: [{ timestamp: 1794895200 }] },
      },
      {
        name: "shop_orders_refresh_schedule",
        cronSchedule: "7 * * * *",
        executionTimezone: "America/New_York",
        description: "Refresh",
        tags: [
          { key: "analytics/schedule-role", value: "refresh" },
          { key: "analytics/cadence-setting", value: "sources.shop_orders.schedule.refresh" },
          { key: "analytics/cadences", value: "hourly daily weekly" },
          { key: "analytics/time-setting", value: "sources.shop_orders.schedule.at" },
        ],
        scheduleState: { ...baseState, status: "RUNNING" },
        futureTicks: { results: [{ timestamp: 1794888420 }] },
      },
    ];
    dagster.replies.push({ body: base });
    const [, orders] = await dagsterLoads(dagster.url).list();
    expect(orders?.schedules.map((s) => [s.name, s.title, s.role, s.timeSetting])).toEqual([
      ["shop_orders_refresh_schedule", "Keep up to date", "refresh", undefined],
      [
        "shop_orders_daily_audit_schedule",
        "Daily audit",
        "daily_audit",
        "sources.shop_orders.schedule.audits.daily.at",
      ],
      [
        "shop_orders_weekly_audit_schedule",
        "Weekly audit",
        "weekly_audit",
        "sources.shop_orders.schedule.audits.weekly.at",
      ],
    ]);
  });

  it("gives each schedule its own last run and how long its runs take, and a job what starts it", async () => {
    dagster.replies.push({ body: scheduleRuns });
    const [build, orders] = await dagsterLoads(dagster.url).list();
    expect(build).toMatchObject({
      name: "dbt_build",
      about: "Turns loaded data into the tables your numbers read.",
      sensors: [{ name: "dbt_build_after_loads_sensor", title: "After loads", on: true }],
      lastRun: { id: "b1c58606-93fb-4598-b0f3-e33a527d3e6d", status: "succeeded" },
      usualSeconds: 1,
    });
    expect(orders?.sensors).toBeUndefined();
    expect(
      orders?.schedules.map(({ title, lastRun, usualSeconds }) => [
        title,
        lastRun?.id,
        usualSeconds,
      ]),
    ).toEqual([
      ["Nightly catch-up", "e40a02f3-afb4-4189-ace4-dcc7a817be6c", 1],
      ["Keep up to date", "aba26011-faae-418a-8e0e-e1bfcb6f2f71", 1],
    ]);
  });

  it("gives no next run to a load whose only schedule is stopped", async () => {
    dagster.replies.push({ body: listing });
    const [profiles] = await dagsterLoads(dagster.url).list();
    expect(profiles).not.toHaveProperty("nextRunAt");
  });

  it.each([
    ["QUEUED", "queued"],
    ["STARTED", "running"],
    ["CANCELING", "running"],
    ["FAILURE", "failed"],
    ["CANCELED", "canceled"],
  ] as const)("reads Dagster's %s as %s", async (status, expected) => {
    const text = JSON.stringify(listing).replace('"status":"SUCCESS"', `"status":"${status}"`);
    dagster.replies.push({ body: JSON.parse(text) });
    const [, orders] = await dagsterLoads(dagster.url).list();
    expect(orders?.lastRun?.status).toBe(expected);
  });
});

describe("drops", () => {
  it("starts a drop job with the name as its one setting, and the person's tags", async () => {
    dagster.replies.push(...jobReplies(dropListing("dbt_check_drop"), "dbt_check_drop"), {
      body: started,
    });
    const run = await dagsterDrops(dagster.url).start(DROPS.dbtScratch, "fct_refunds", tags);
    expect(run).toEqual({ id: "90fd7875-781f-43ee-929f-eeef18a674d8", status: "queued" });
    expect(dagster.received[2]?.variables).toMatchObject({
      params: {
        selector: { jobName: "dbt_check_drop" },
        runConfigData: { ops: { check_dbt_draft: { config: { name: "fct_refunds" } } } },
        executionMetadata: {
          tags: [
            { key: "dipper/started-by", value: "li@acme.com" },
            { key: "dipper/surface", value: "cli" },
          ],
        },
      },
    });
  });

  it("names a removed Google Sheets tab to source_table_drop in its tab setting", async () => {
    const tableDrop = structuredClone(dropListing("source_table_drop"));
    for (const { solid } of tableDrop.data.repositoriesOrError.nodes
      .flatMap((each) => each.pipelines)
      .flatMap((each) => each.solidHandles)) {
      const [field] = solid.definition.configField.configType.fields;
      solid.definition.configField.configType.fields = field ? [{ ...field, name: "table" }] : [];
    }
    dagster.replies.push(...jobReplies(tableDrop, "source_table_drop"), { body: started });
    await dagsterDrops(dagster.url).start(DROPS.sourceTable, "google_sheets.catalog.targets", tags);
    expect(dagster.received[2]?.variables).toMatchObject({
      params: {
        selector: { jobName: "source_table_drop" },
        runConfigData: {
          ops: { check_dbt_draft: { config: { table: "google_sheets.catalog.targets" } } },
        },
      },
    });
  });

  it("says Dagster has no such job, before starting anything", async () => {
    dagster.replies.push(...jobReplies(listingCheck, "dbt_check"));
    expect(
      await rejectionOf(dagsterDrops(dagster.url).start(DROPS.modelTable, "fct_old", tags)),
    ).toMatchObject({ code: "not_set_up" });
    expect(dagster.received).toHaveLength(1);
  });
});

describe("reload", () => {
  it("changes cadence without reading all jobs' histories or fetching the verified load again", async () => {
    const repo = await clientRepoWith(
      "client.yaml",
      "sources:\n  shop_orders:\n    schedule:\n      refresh: hourly\n",
      true,
    );
    const context = contextIn(repo, "omar@acme.com", {
      apiUrl: "http://127.0.0.1:1",
      secret: "test",
    });
    const load = "shop_orders_load";
    const schedule = "shop_orders_refresh_schedule";
    const daily = structuredClone(listing);
    for (const job of daily.data.repositoriesOrError.nodes.flatMap((node) => node.pipelines)) {
      for (const entry of job.schedules) {
        if (entry.name === schedule) {
          entry.cronSchedule = "7 6 * * *";
        }
      }
    }
    dagster.replies.push(
      ...jobReplies(listing, load),
      { body: reloaded },
      ...jobReplies(daily, load),
    );
    const result = await runCommand(
      "load.cadence.set",
      { load, schedule, cadence: "daily" },
      { ...context, loads: dagsterLoads(dagster.url) },
    );
    expect(result).toMatchObject({
      ok: true,
      result: {
        load: {
          schedules: [{}, { name: schedule, cron: "7 6 * * *" }],
        },
      },
    });
    expect(dagster.received.filter(({ query }) => query.includes("query Loads"))).toHaveLength(0);
    expect(dagster.received).toHaveLength(5);
  });

  const hourly = (loads: readonly { name: string; schedules: { cron: string }[] }[]) =>
    loads.find((load) => load.name === "shop_orders_load")?.schedules.at(-1)?.cron === "7 * * * *";
  const reloading = async (location = "ingestion") =>
    dagsterLoads(dagster.url).reload({ location, settled: hourly });

  it("reloads the code location by name, then checks its loads show the change", async () => {
    dagster.replies.push({ body: reloaded }, { body: listing });
    expect(await reloading()).toEqual({ ok: true });
    expect(dagster.received[0]?.query).toContain("reloadRepositoryLocation");
    expect(dagster.received[0]?.variables).toEqual({ location: "ingestion" });
    expect(dagster.received).toHaveLength(2);
  });

  it("waits a minute for the reload, which loads every definition again, and 15 seconds for the listing", async () => {
    const limits = vi.spyOn(AbortSignal, "timeout");
    dagster.replies.push({ body: reloaded }, { body: listing });
    await reloading();
    expect(limits.mock.calls).toEqual([[60_000], [15_000]]);
    limits.mockRestore();
  });

  it("says how long it waited when the reload gets no answer", async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const limits = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(20));
    dagster.replies.push("silent");
    expect((await rejectionOf(reloading())).message).toMatch(
      "Dagster didn't answer within 60 seconds.",
    );
    limits.mockRestore();
  });

  it("says so when the location reloaded with the schedule as it was", async () => {
    const before: unknown = JSON.parse(
      JSON.stringify(listing).replace('"7 * * * *"', '"7 6 * * *"'),
    );
    dagster.replies.push({ body: reloaded }, { body: before });
    expect(await reloading()).toEqual({
      ok: false,
      reason:
        "Its code location reloaded with the schedule as it was, so it may not read client.yaml again on a reload.",
    });
  });

  it("gives the error the definitions raised when they don't load, without the stack", async () => {
    dagster.replies.push({ body: reloadFailed });
    expect(await reloading()).toEqual({
      ok: false,
      reason:
        "ValueError: client.yaml: sources.shop_orders.schedule.refresh: every_minute is not a cadence",
    });
    expect(dagster.received).toHaveLength(1);
  });

  it("gives Dagster's reason when it can't reload the location", async () => {
    dagster.replies.push({ body: reloadMissing });
    expect(await reloading("defs.py")).toEqual({
      ok: false,
      reason: "Location defs.py does not exist.",
    });
  });
});

describe("failures", () => {
  it("reports a Dagster that isn't running", async () => {
    expect(await rejectionOf(dagsterLoads("http://127.0.0.1:1").list())).toMatchObject({
      code: "upstream",
      message: "Can't reach Dagster at http://127.0.0.1:1.",
    });
  });

  it("stops waiting when the caller does", async () => {
    dagster.replies.push("silent");
    const listed = dagsterLoads(dagster.url).list(AbortSignal.timeout(20));
    expect(await rejectionOf(listed)).toMatchObject({
      code: "upstream",
      message: "The caller stopped waiting, so Dipper stopped asking Dagster.",
    });
  });

  it.each<[string, Parameters<typeof dagster.replies.push>[0], string]>([
    ["a failure", { status: 500, body: {} }, "Dagster failed (500)."],
    ["a reply that isn't JSON", { text: "<html>" }, "Dagster sent a reply that isn't JSON."],
    ["a reply of another shape", { body: { data: {} } }, "Dagster sent a reply Dipper can't read."],
    [
      "an error inside Dagster",
      { body: { data: { repositoriesOrError: { __typename: "PythonError", message: "boom" } } } },
      "Dagster couldn't list its jobs.",
    ],
  ])("reports %s", async (_what, reply, message) => {
    dagster.replies.push(reply);
    expect(await rejectionOf(dagsterLoads(dagster.url).list())).toMatchObject({
      code: "upstream",
      message,
    });
  });
});

describe("dagsterPorts", () => {
  it("builds every Dagster port for a Dagster URL", () => {
    expect(Object.keys(dagsterPorts(dagster.url)).toSorted()).toEqual([
      "dagster",
      "dbtChecks",
      "drops",
      "histories",
      "loads",
      "lookups",
      "pipeChecks",
      "runs",
    ]);
  });
});
