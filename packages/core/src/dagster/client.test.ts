// The Dagster client against a fake Dagster that answers with replies recorded from a real one
// (Dagster 1.13.28, over a small made-up repository shaped like the pipelines toolkit's jobs).
import { writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { clientRepoWith, contextIn } from "../commands/client-repo.ts";
import { Value } from "typebox/value";
import { LoadList } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { pipelineJobs } from "../sources/library.ts";
import { contractWithoutConnectors, setUp } from "../test/sources.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { NON_LOAD_JOBS } from "../loads/pipelines-jobs.ts";
import { dagsterDrops, dagsterHistory, dagsterLoads, dagsterPorts } from "./client.ts";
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

/** Startable jobs with the same shape as the recorded dbt_check job. */
function jobListing(...names: string[]): typeof listingCheck {
  const copy = structuredClone(listingCheck);
  for (const repo of copy.data.repositoriesOrError.nodes) {
    repo.pipelines = repo.pipelines.flatMap((job) =>
      names.map((name) => ({ ...job, name, tags: [...job.tags] })),
    );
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
  it("reads only the requested job in full when looking up a raw dataset", async () => {
    const { context, repoDir } = await setUp();
    const load = "mail_profiles_load";
    dagster.replies.push(...jobReplies(listing, load));
    const result = await runCommand(
      "source.raw.look",
      { load },
      {
        ...context,
        loads: dagsterLoads(dagster.url),
        cubeDrafts: repoDir,
      },
    );
    expect(result).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(dagster.received).toHaveLength(2);
    expect(dagster.received[0]?.query).toContain("query Names");
    expect(dagster.received[1]?.variables).toMatchObject({ selector: { pipelineName: load } });
  });

  it("lists only startable loads, with settings, dataset and latest run", async () => {
    dagster.replies.push({ body: listing });
    const loads = await dagsterLoads(dagster.url).list();
    expect(dagster.received).toHaveLength(1);
    expect(loads).toHaveLength(2);
    const [profiles, orders] = loads;
    expect(profiles).toMatchObject({
      name: "mail_profiles_load",
      title: "Mail Profiles",
      location: "defs.py",
      description: "Load every profile.",
      settings: [],
    });
    expect(profiles).not.toHaveProperty("dataset");
    expect(orders).toMatchObject({
      name: "shop_orders_load",
      title: "Shop Orders",
      dataset: "raw_shop_orders",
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

  it.each(["maintenance", "lookup", "check", "unrecognized"])(
    "never offers a scheduled %s job for loading, scheduling or history",
    async (role) => {
      const body = structuredClone(listing);
      const name = "shop_orders_load";
      for (const repo of body.data.repositoriesOrError.nodes) {
        for (const job of repo.pipelines) {
          if (job.name === name) {
            job.tags = [...job.tags, { key: "analytics/job-role", value: role }];
          }
        }
      }
      const loads = dagsterLoads(dagster.url);
      dagster.replies.push({ body }, ...jobReplies(body, name));
      expect((await loads.list()).map((l) => l.name)).toEqual(["mail_profiles_load"]);
      expect(await loads.list(undefined, name)).toEqual([]);
      dagster.replies.push(...jobReplies(body, name), ...jobReplies(body, name));
      expect(await rejectionOf(loads.start({ load: name, settings: {}, tags }))).toMatchObject({
        code: "not_found",
      });
      expect(
        await rejectionOf(loads.switchSchedule({ load: name, schedule: "refresh", on: true })),
      ).toMatchObject({ code: "not_found" });
      dagster.replies.push(...jobReplies(body, name));
      expect(await rejectionOf(dagsterHistory(dagster.url).read(name))).toMatchObject({
        code: "not_found",
      });
      dagster.replies.push({ body: reloaded }, { body });
      expect(
        await loads.reload({
          location: "ingestion",
          settled: (jobs) => jobs.every(({ name: id }) => id !== name),
        }),
      ).toEqual({ ok: true });
      expect(dagster.received.filter(({ query }) => query.includes("mutation"))).toHaveLength(1);
    },
  );

  it("refuses a job whose load tag disappeared before launch", async () => {
    const body = structuredClone(listing);
    const name = "shop_orders_load";
    for (const repo of body.data.repositoriesOrError.nodes) {
      for (const job of repo.pipelines) {
        if (job.name === name) {
          job.tags = job.tags.filter(({ key }) => key !== "analytics/startable");
        }
      }
    }
    dagster.replies.push(
      ...jobReplies(listing, name).slice(0, 1),
      ...jobReplies(body, name).slice(1),
      { body: started },
    );
    const run = dagsterLoads(dagster.url).start({ load: name, settings: {}, tags });
    expect(await rejectionOf(run)).toMatchObject({ code: "not_found" });
    expect(dagster.received).toHaveLength(2);
  });

  it("uses explicit roles for new loads and builds, and hides an unclassified manual job", async () => {
    const body = jobListing("daily_import", "compile_models", "inspect_files");
    for (const repo of body.data.repositoriesOrError.nodes) {
      for (const job of repo.pipelines) {
        if (job.name !== "inspect_files") {
          job.tags.push({
            key: "analytics/job-role",
            value: job.name === "daily_import" ? "load" : "build",
          });
        }
      }
    }
    dagster.replies.push({ body }, ...jobReplies(body, "inspect_files"));
    const loads = dagsterLoads(dagster.url);
    expect(await loads.list()).toMatchObject([
      { name: "compile_models", jobRole: "build" },
      { name: "daily_import", jobRole: "load" },
    ]);
    expect(
      await rejectionOf(loads.start({ load: "inspect_files", settings: {}, tags })),
    ).toMatchObject({ code: "not_found" });
    expect(dagster.received).toHaveLength(3);
  });

  it("lists a load alongside check, lookup and drop jobs without offering them as loads", async () => {
    // Keep these names covered even when Pipelines retires them before Dipper upgrades.
    const jobs = new Set([
      "dbt_check",
      "google_sheets_tabs",
      "google_sheets_tab_drop",
      "lake_move",
      "lake_rollback",
      ...Object.keys(NON_LOAD_JOBS),
    ]);
    const body = jobListing("orders_load", ...jobs);
    for (const repo of body.data.repositoriesOrError.nodes) {
      for (const job of repo.pipelines) {
        job.tags.push({ key: "analytics/job-role", value: "load" });
      }
    }
    dagster.replies.push({ body });
    const loads = await dagsterLoads(dagster.url).list();
    expect(loads.map(({ name }) => name)).toEqual(["orders_load"]);
  });

  it.each([
    { load: "dbt_check", settings: {} },
    { load: "google_sheets_tab_drop", settings: { tab: "catalog.targets" } },
  ] as const)("refuses $load as a load before contacting Dagster", async ({ load, settings }) => {
    const loads = dagsterLoads(dagster.url);
    const error = await rejectionOf(loads.start({ load, settings, tags }));
    expect(error).toMatchObject({ code: "not_found" });
    expect(error.message).toContain(load);
    expect(dagster.received).toHaveLength(0);
  });

  it("requires roles on a stack that declares them, even for a scheduled source", async () => {
    const { context } = await setUp();
    const { sources } = context;
    if (sources === undefined) {
      throw new Error("Expected a Pipelines contract.");
    }
    const name = "shop_orders_load";
    await writeFile(
      sources.contract,
      JSON.stringify({
        ...contractWithoutConnectors(),
        startable_jobs: {
          role_tag: "analytics/job-role",
          by_source: { shop_orders: { [name]: {} } },
        },
      }),
    );
    const body = structuredClone(listing);
    for (const repo of body.data.repositoriesOrError.nodes) {
      for (const job of repo.pipelines) {
        if (job.name === "mail_profiles_load") {
          job.tags = [...job.tags, { key: "analytics/job-role", value: "load" }];
        }
      }
    }
    const { loads, histories } = dagsterPorts(dagster.url, async () => pipelineJobs(sources));
    if (!loads || !histories) {
      throw new Error("Expected the Dagster load and history adapters.");
    }
    dagster.replies.push({ body }, ...jobReplies(body, name), ...jobReplies(body, name));
    expect((await loads.list()).map((item) => item.name)).toEqual(["mail_profiles_load"]);
    expect(await loads.list(undefined, name)).toEqual([]);
    expect(await rejectionOf(loads.start({ load: name, settings: {}, tags }))).toMatchObject({
      code: "not_found",
    });
    dagster.replies.push(...jobReplies(body, name), ...jobReplies(historyListing, "toy_load"));
    expect(
      await rejectionOf(
        loads.switchSchedule({ load: name, schedule: "shop_orders_refresh_schedule", on: false }),
      ),
    ).toMatchObject({ code: "not_found", message: `There is no load named ${name}.` });
    expect(
      await rejectionOf(histories.start({ load: "toy_load", reload: false, tags })),
    ).toMatchObject({ code: "not_found", message: "There is no load named toy_load." });
    expect(dagster.received.some(({ query }) => query.includes("mutation"))).toBe(false);
  });

  it("keeps older unscheduled sources, named connections and custom pipes without role tags", async () => {
    const {
      context: { sources },
    } = await setUp();
    if (!sources) {
      throw new Error("Expected a Pipelines contract.");
    }
    const loads = dagsterLoads(dagster.url, async () => pipelineJobs(sources));
    const body = jobListing("klaviyo_load", "bigquery_east_load", "pipe_helpdesk_load", "cleanup");
    dagster.replies.push({ body }, ...jobReplies(body, "bigquery_east_load"), { body: started });
    expect((await loads.list()).map(({ name }) => name)).toEqual([
      "bigquery_east_load",
      "klaviyo_load",
      "pipe_helpdesk_load",
    ]);
    expect(await loads.start({ load: "bigquery_east_load", settings: {}, tags })).toMatchObject({
      status: "queued",
    });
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
    const loads = dagsterLoads(dagster.url, async () => pipelineJobs(sources));
    dagster.replies.push({ body: jobListing(job) });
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

  it("shows each schedule and the earliest next run among those switched on", async () => {
    dagster.replies.push({ body: listing });
    const [profiles, orders] = await dagsterLoads(dagster.url).list();
    // Profiles is stopped. Orders runs at 04:07, before its nightly catch-up at 06:30.
    expect(profiles).not.toHaveProperty("nextRunAt");
    expect(orders?.nextRunAt).toBe("2026-11-17T04:07:00.000Z");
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

  it.each(["weekly_audit", "daily_audit"])(
    "keeps %s separate from a newer refresh, history and other connections through load.list",
    async (failed) => {
      const base = structuredClone(scheduleRuns);
      const location = base.data.repositoriesOrError.nodes[0];
      const orders = location?.pipelines.find(({ name }) => name === "shopify_orders_dlt_load");
      const template = orders?.schedules[0];
      if (!orders || !template || !location) {
        throw new Error("Missing run fixture");
      }
      const run = (runId: string, at: string, status = "SUCCESS") => {
        const startTime = Date.parse(`2026-11-15T${at}:00Z`) / 1000;
        return { runId, status, startTime, endTime: startTime + 10 };
      };
      const schedule = (role: string, at: string) => ({
        ...template,
        name: `shopify_orders_dlt_${role}_schedule`,
        tags: [{ key: "analytics/schedule-role", value: role }],
        scheduleState: {
          id: role,
          status: "RUNNING",
          runs: [run(role, at, role === failed ? "FAILURE" : "SUCCESS")],
        },
      });
      orders.schedules = [
        schedule("refresh", "06:15"),
        schedule("daily_audit", "06:00"),
        schedule("weekly_audit", "03:00"),
      ];
      orders.runs = [run("history", "07:00"), run("refresh", "06:15")];
      const other = structuredClone(orders);
      other.name = "shopify_other_orders_load";
      other.schedules = [schedule("refresh", "07:30")];
      location.pipelines.push(other);
      const ask = async () => {
        dagster.replies.push({ body: base });
        const answer = await runCommand(
          "load.list",
          {},
          {
            ...contextIn("/nowhere", "sam@acme.com", {
              apiUrl: "http://127.0.0.1:1",
              secret: "test",
            }),
            loads: dagsterLoads(dagster.url),
          },
        );
        if (!answer.ok || !Value.Check(LoadList, answer.result)) {
          throw new Error("No loads");
        }
        const { loads } = answer.result;
        const byJob = (name: string) => loads.find((load) => load.name === name);
        const job = byJob(orders.name);
        expect(job?.lastRun).toMatchObject({ id: "history", status: "succeeded" });
        expect(byJob(other.name)?.schedules[0]?.lastRun?.status).toBe("succeeded");
        return (role: string) => job?.schedules.find((item) => item.role === role)?.lastRun;
      };
      const latest = await ask();
      expect(latest(failed)).toMatchObject({ id: failed, status: "failed" });
      const unaffected = failed === "weekly_audit" ? "daily_audit" : "weekly_audit";
      expect(latest(unaffected)).toMatchObject({ id: unaffected, status: "succeeded" });
      expect(latest("refresh")).toMatchObject({ id: "refresh", status: "succeeded" });
      const retry = orders.schedules.find(({ scheduleState }) => scheduleState.id === failed);
      if (!retry) {
        throw new Error("Missing audit");
      }
      retry.scheduleState.runs.unshift(run("retry", "07:45"));
      expect((await ask())(failed)).toMatchObject({ id: "retry", status: "succeeded" });
    },
  );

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
    dagster.replies.push(...jobReplies(jobListing("dbt_check_drop"), "dbt_check_drop"), {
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
    const tableDrop = jobListing("source_table_drop");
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
