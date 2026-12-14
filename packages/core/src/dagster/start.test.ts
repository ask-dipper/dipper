// Starting a load and switching its schedules, each of which finds the one job by name and reads
// it alone, against a fake Dagster answering with replies recorded from Dagster 1.13.28.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { dagsterLoads } from "./client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "./fake.ts";
import jobMissing from "./fixtures/job-missing.json" with { type: "json" };
import listing from "./fixtures/listing.json" with { type: "json" };
import missingJob from "./fixtures/missing-job.json" with { type: "json" };
import refusedSettings from "./fixtures/refused-settings.json" with { type: "json" };
import scheduleMissing from "./fixtures/schedule-missing.json" with { type: "json" };
import scheduleOff from "./fixtures/schedule-off.json" with { type: "json" };
import dryRun from "./fixtures/schedule-dry-run.json" with { type: "json" };
import scheduleOn from "./fixtures/schedule-on.json" with { type: "json" };
import scheduleRuns from "./fixtures/listing-schedule-runs.json" with { type: "json" };
import started from "./fixtures/started.json" with { type: "json" };

let dagster: FakeDagster;

beforeEach(async () => {
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

const tags = { "dipper/started-by": "li@acme.com", "dipper/surface": "cli" };

describe("start", () => {
  it("starts the run a schedule would start now, with that run's settings and tags", async () => {
    dagster.replies.push(
      ...jobReplies(scheduleRuns, "shopify_orders_dlt_load"),
      { body: dryRun },
      { body: started },
    );
    const run = await dagsterLoads(dagster.url).start({
      load: "shopify_orders_dlt_load",
      settings: {},
      tags,
      schedule: "shopify_orders_dlt_lookback_schedule",
    });
    expect(run).toEqual({ id: "90fd7875-781f-43ee-929f-eeef18a674d8", status: "queued" });
    expect(dagster.received[2]?.variables).toMatchObject({
      selector: {
        repositoryLocationName: "defs.py",
        repositoryName: "__repository__",
        scheduleName: "shopify_orders_dlt_lookback_schedule",
      },
    });
    expect(dagster.received[3]?.variables).toEqual({
      params: {
        selector: {
          repositoryLocationName: "defs.py",
          repositoryName: "__repository__",
          jobName: "shopify_orders_dlt_load",
        },
        runConfigData: "ops:\n  raw__shopify__orders_raw:\n    config:\n      kind: lookback\n",
        executionMetadata: {
          tags: [
            { key: "dagster/schedule_name", value: "shopify_orders_dlt_lookback_schedule" },
            { key: "x", value: "y" },
            { key: "dipper/started-by", value: "li@acme.com" },
            { key: "dipper/surface", value: "cli" },
          ],
        },
      },
    });
  });

  it("preserves the table selection when a schedule is started manually", async () => {
    const assetSelection = [{ path: ["raw", "orders"] }];
    const evaluationResult = {
      runRequests: [
        { ...dryRun.data.scheduleDryRun.evaluationResult.runRequests[0], assetSelection },
      ],
    };
    const scheduleDryRun = { ...dryRun.data.scheduleDryRun, evaluationResult };
    dagster.replies.push(
      ...jobReplies(scheduleRuns, "shopify_orders_dlt_load"),
      { body: { data: { scheduleDryRun } } },
      { body: started },
    );
    await dagsterLoads(dagster.url).start({
      load: "shopify_orders_dlt_load",
      settings: {},
      tags,
      schedule: "shopify_orders_dlt_refresh_schedule",
    });
    expect(dagster.received[2]?.query).toContain("assetSelection");
    expect(dagster.received[3]?.variables).toMatchObject({
      params: { selector: { assetSelection } },
    });
  });

  it("never silently starts only the first of several manual requests", async () => {
    const request = dryRun.data.scheduleDryRun.evaluationResult.runRequests[0];
    const evaluationResult = { runRequests: [request, request] };
    const scheduleDryRun = { ...dryRun.data.scheduleDryRun, evaluationResult };
    dagster.replies.push(
      ...jobReplies(scheduleRuns, "shopify_orders_dlt_load"),
      { body: { data: { scheduleDryRun } } },
      { body: started },
    );
    const run = dagsterLoads(dagster.url).start({
      load: "shopify_orders_dlt_load",
      settings: {},
      tags,
      schedule: "shopify_orders_dlt_refresh_schedule",
    });
    expect(await rejectionOf(run)).toMatchObject({ code: "conflict" });
    expect(dagster.received).toHaveLength(3);
  });

  it("refuses a schedule the load doesn't have, and asks Dagster to start nothing", async () => {
    dagster.replies.push(...jobReplies(scheduleRuns, "shopify_orders_dlt_load"));
    expect(
      await rejectionOf(
        dagsterLoads(dagster.url).start({
          load: "shopify_orders_dlt_load",
          settings: {},
          tags,
          schedule: "nope",
        }),
      ),
    ).toMatchObject({
      code: "not_found",
      message:
        "shopify_orders_dlt_load has no schedule named nope. Its schedules are shopify_orders_dlt_lookback_schedule, shopify_orders_dlt_refresh_schedule.",
    });
    expect(dagster.received).toHaveLength(2);
  });

  it("identifies an explicit permission refusal as a forbidden launch", async () => {
    dagster.replies.push(...jobReplies(listing, "shop_orders_load"), {
      body: { data: { launchRun: { __typename: "UnauthorizedError" } } },
    });
    expect(
      await rejectionOf(
        dagsterLoads(dagster.url).start({ load: "shop_orders_load", settings: {}, tags }),
      ),
    ).toMatchObject({ code: "forbidden" });
  });

  it("says so when the schedule would start no run now", async () => {
    const skipped = {
      data: {
        scheduleDryRun: {
          __typename: "DryRunInstigationTick",
          evaluationResult: { skipReason: "Nothing new to read", error: null, runRequests: [] },
        },
      },
    };
    dagster.replies.push(...jobReplies(scheduleRuns, "shopify_orders_dlt_load"), {
      body: skipped,
    });
    expect(
      await rejectionOf(
        dagsterLoads(dagster.url).start({
          load: "shopify_orders_dlt_load",
          settings: {},
          tags,
          schedule: "shopify_orders_dlt_refresh_schedule",
        }),
      ),
    ).toMatchObject({
      code: "conflict",
      message: "shopify_orders_dlt_refresh_schedule would start no run now: Nothing new to read",
    });
  });

  it("starts the job where Dagster listed it, with its settings under the op that takes them", async () => {
    dagster.replies.push(...jobReplies(listing, "shop_orders_load"), { body: started });
    const run = await dagsterLoads(dagster.url).start({
      load: "shop_orders_load",
      settings: { start: "2026-11-01T00:00:00+00:00", workers: 2 },
      tags,
    });
    expect(run).toEqual({ id: "90fd7875-781f-43ee-929f-eeef18a674d8", status: "queued" });
    expect(dagster.received[1]?.variables).toEqual({
      selector: {
        repositoryLocationName: "defs.py",
        repositoryName: "__repository__",
        pipelineName: "shop_orders_load",
      },
    });
    expect(dagster.received[2]?.variables).toEqual({
      params: {
        selector: {
          repositoryLocationName: "defs.py",
          repositoryName: "__repository__",
          jobName: "shop_orders_load",
        },
        runConfigData: {
          ops: {
            raw__shop__orders_raw: { config: { start: "2026-11-01T00:00:00+00:00", workers: 2 } },
          },
        },
        executionMetadata: {
          tags: [
            { key: "dipper/started-by", value: "li@acme.com" },
            { key: "dipper/surface", value: "cli" },
          ],
        },
      },
    });
  });

  it("starts a load with no settings with an empty run config", async () => {
    dagster.replies.push(...jobReplies(listing, "mail_profiles_load"), { body: started });
    await dagsterLoads(dagster.url).start({ load: "mail_profiles_load", settings: {}, tags });
    expect(dagster.received[2]?.variables).toMatchObject({ params: { runConfigData: {} } });
  });

  it("says there is no such load, and starts nothing, for a job that isn't startable", async () => {
    dagster.replies.push(...jobReplies(listing, "shop_orders_history"));
    const starting = dagsterLoads(dagster.url).start({
      load: "shop_orders_history",
      settings: {},
      tags,
    });
    expect(await rejectionOf(starting)).toMatchObject({
      code: "not_found",
      message: "There is no load named shop_orders_history.",
    });
    expect(dagster.received).toHaveLength(1);
  });

  it.each([
    [
      "a setting the load doesn't take",
      { since: "2026-11-01" },
      "shop_orders_load takes no setting named since. Its settings are end, restart, start, workers.",
    ],
    ["a value of the wrong kind", { workers: "many" }, "The setting workers takes a number."],
    ["text where a yes or no goes", { restart: "yes" }, "The setting restart takes true or false."],
  ])("refuses %s before it asks Dagster to start", async (_what, settings, message) => {
    dagster.replies.push(...jobReplies(listing, "shop_orders_load"));
    const starting = dagsterLoads(dagster.url).start({ load: "shop_orders_load", settings, tags });
    expect(await rejectionOf(starting)).toMatchObject({ code: "invalid_input", message });
    expect(dagster.received).toHaveLength(2);
  });

  it("refuses any setting on a load that takes none", async () => {
    dagster.replies.push(...jobReplies(listing, "mail_profiles_load"));
    const starting = dagsterLoads(dagster.url).start({
      load: "mail_profiles_load",
      settings: { start: "2026-11-01" },
      tags,
    });
    expect(await rejectionOf(starting)).toMatchObject({
      code: "invalid_input",
      message: "mail_profiles_load takes no settings.",
    });
  });

  it("names the settings Dagster refuses, and never their values", async () => {
    dagster.replies.push(...jobReplies(listing, "shop_orders_load"), { body: refusedSettings });
    const starting = dagsterLoads(dagster.url).start({
      load: "shop_orders_load",
      settings: { workers: 2 },
      tags,
    });
    expect(await rejectionOf(starting)).toMatchObject({
      code: "invalid_input",
      message: "Dagster refused the settings of shop_orders_load: workers.",
    });
  });

  it("reports a job that left Dagster between finding and reading it", async () => {
    const [names] = jobReplies(listing, "mail_profiles_load");
    dagster.replies.push(names ?? "silent", { body: jobMissing });
    const starting = dagsterLoads(dagster.url).start({
      load: "mail_profiles_load",
      settings: {},
      tags,
    });
    expect(await rejectionOf(starting)).toMatchObject({
      code: "not_found",
      message: "There is no load named mail_profiles_load.",
    });
    expect(dagster.received).toHaveLength(2);
  });

  it("reports a job that left Dagster between reading and starting it", async () => {
    dagster.replies.push(...jobReplies(listing, "mail_profiles_load"), { body: missingJob });
    const starting = dagsterLoads(dagster.url).start({
      load: "mail_profiles_load",
      settings: {},
      tags,
    });
    expect(await rejectionOf(starting)).toMatchObject({
      code: "not_found",
      message: "There is no load named mail_profiles_load.",
    });
  });
});

describe("switchSchedule", () => {
  it.each([
    { load: "shop_orders_load", schedule: "shop_orders_refresh_schedule", on: true },
    { load: "mail_profiles_load", schedule: "mail_profiles_refresh_schedule", on: false },
  ])("returns the current load when $schedule is already on=$on", async (change) => {
    dagster.replies.push({ body: listing });
    const loads = dagsterLoads(dagster.url);
    const current = (await loads.list()).find(({ name }) => name === change.load);
    if (current === undefined) {
      throw new Error("Expected the current load in the listing.");
    }
    dagster.replies.push(...jobReplies(listing, change.load));
    const before = dagster.received.length;
    expect(await loads.switchSchedule(change)).toEqual(current);
    expect(dagster.received.slice(before).map(({ query }) => query)).toEqual<unknown>([
      expect.stringContaining("query Names"),
      expect.stringContaining("query Job"),
    ]);
  });

  it("switches a schedule on by where Dagster keeps it, and answers with the load as it now is", async () => {
    const replies = jobReplies(listing, "mail_profiles_load");
    dagster.replies.push(...replies, { body: scheduleOn }, ...replies);
    const load = await dagsterLoads(dagster.url).switchSchedule({
      load: "mail_profiles_load",
      schedule: "mail_profiles_refresh_schedule",
      on: true,
    });
    expect(load.name).toBe("mail_profiles_load");
    expect(dagster.received).toHaveLength(5);
    expect(dagster.received[2]?.query).toContain("startSchedule");
    expect(dagster.received[2]?.variables).toEqual({
      selector: {
        repositoryLocationName: "defs.py",
        repositoryName: "__repository__",
        scheduleName: "mail_profiles_refresh_schedule",
      },
    });
  });

  it("answers with whether the load keeps tables by day, as load.list does", async () => {
    const { repositoriesOrError } = listing.data;
    const nodes = repositoriesOrError.nodes.map((repository) => ({
      ...repository,
      partitionSets: [{ pipelineName: "mail_profiles_load" }],
    }));
    const byDay = { data: { repositoriesOrError: { ...repositoriesOrError, nodes } } };
    const replies = jobReplies(byDay, "mail_profiles_load");
    dagster.replies.push(...replies, { body: scheduleOn }, ...replies);
    const load = await dagsterLoads(dagster.url).switchSchedule({
      load: "mail_profiles_load",
      schedule: "mail_profiles_refresh_schedule",
      on: true,
    });
    expect(load.byDay).toBe(true);
    expect(dagster.received[0]?.query).toContain("partitionSets { pipelineName }");
  });

  it("switches a schedule off by its state's id", async () => {
    const replies = jobReplies(listing, "shop_orders_load");
    dagster.replies.push(...replies, { body: scheduleOff }, ...replies);
    await dagsterLoads(dagster.url).switchSchedule({
      load: "shop_orders_load",
      schedule: "shop_orders_refresh_schedule",
      on: false,
    });
    expect(dagster.received[2]?.query).toContain("stopRunningSchedule");
    expect(dagster.received[2]?.variables).toEqual({
      id: "27adb9df9492692230c955226e95f28de901a2e1::4e89256c411488f0570bf9d29ba15d52846480f6",
    });
  });

  it("refuses a schedule the load doesn't have, naming its schedules, and switches nothing", async () => {
    dagster.replies.push(...jobReplies(listing, "shop_orders_load"));
    const switching = dagsterLoads(dagster.url).switchSchedule({
      load: "shop_orders_load",
      schedule: "mail_profiles_refresh_schedule",
      on: true,
    });
    expect(await rejectionOf(switching)).toMatchObject({
      code: "not_found",
      message:
        "shop_orders_load has no schedule named mail_profiles_refresh_schedule. Its schedules are shop_orders_lookback_schedule, shop_orders_refresh_schedule.",
    });
    expect(dagster.received).toHaveLength(2);
  });

  it("says there is no such load for a job that isn't startable", async () => {
    dagster.replies.push(...jobReplies(listing, "shop_orders_history"));
    const switching = dagsterLoads(dagster.url).switchSchedule({
      load: "shop_orders_history",
      schedule: "shop_orders_refresh_schedule",
      on: true,
    });
    expect(await rejectionOf(switching)).toMatchObject({
      code: "not_found",
      message: "There is no load named shop_orders_history.",
    });
  });

  it("reports a schedule that left Dagster between listing and switching", async () => {
    dagster.replies.push(...jobReplies(listing, "shop_orders_load"), { body: scheduleMissing });
    const switching = dagsterLoads(dagster.url).switchSchedule({
      load: "shop_orders_load",
      schedule: "shop_orders_refresh_schedule",
      on: false,
    });
    expect(await rejectionOf(switching)).toMatchObject({
      code: "not_found",
      message: "shop_orders_load has no schedule named shop_orders_refresh_schedule.",
    });
  });
});
