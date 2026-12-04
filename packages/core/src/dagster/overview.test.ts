// Everything Dagster lists, against a fake Dagster that answers with replies recorded from a real
// one (Dagster 1.13.25): a pipe's load with a stopped schedule, a build that a sensor starts after
// it and that failed, and a sensor that skipped.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dagsterReads } from "./client.ts";
import { startFakeDagster, type FakeDagster } from "./fake.ts";
import assets from "./fixtures/overview-assets.json" with { type: "json" };
import jobs from "./fixtures/overview-jobs.json" with { type: "json" };

let dagster: FakeDagster;

beforeEach(async () => {
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

describe("jobs", () => {
  it("lists every job with its schedules and the sensors that start it", async () => {
    dagster.replies.push({ body: jobs });
    const { jobs: listed } = await dagsterReads(dagster.url).jobs();
    expect(listed).toEqual([
      {
        name: "dbt_build",
        location: "defs.py",
        description: "Build every model.",
        tags: {},
        startable: false,
        lastRun: {
          id: "57d5310f-81d1-4687-b4ac-37e2502e2e23",
          status: "failed",
          startedAt: "2026-11-22T19:11:58.050Z",
          endedAt: "2026-11-22T19:11:59.513Z",
        },
        schedules: [],
        sensors: ["dbt_build_after_loads"],
      },
      {
        name: "pipe_helpdesk_load",
        location: "defs.py",
        description: "Load the help desk's tickets.",
        tags: { "analytics/dataset": "raw_helpdesk", "analytics/startable": "true" },
        startable: true,
        lastRun: {
          id: "0d2efb9b-af1a-488c-abdd-6b073f74199b",
          status: "succeeded",
          startedAt: "2026-11-22T19:11:43.008Z",
          endedAt: "2026-11-22T19:11:44.513Z",
        },
        schedules: [
          {
            name: "pipe_helpdesk_refresh_schedule",
            cron: "12 6 * * *",
            timezone: "America/New_York",
            description: "Refresh the help desk daily.",
            on: false,
          },
        ],
        sensors: [],
      },
    ]);
  });

  it("lists every sensor with what it starts and how its last look went", async () => {
    dagster.replies.push({ body: jobs });
    const { sensors } = await dagsterReads(dagster.url).jobs();
    expect(sensors).toMatchObject([
      {
        name: "dbt_build_after_loads",
        location: "defs.py",
        kind: "run_status",
        on: true,
        description: "Builds the models after a load succeeds.",
        starts: ["dbt_build"],
        everySeconds: 5,
        lastTick: { status: "skipped", why: "Sensor function returned an empty result" },
      },
      {
        name: "slack_on_failure",
        kind: "standard",
        on: true,
        starts: [],
        lastTick: { status: "skipped", why: "No run has failed since the last look." },
      },
    ]);
  });
});

describe("assets", () => {
  it("lists every asset with what it was last built from and what that run reported", async () => {
    dagster.replies.push({ body: assets });
    await expect(dagsterReads(dagster.url).assets()).resolves.toEqual([
      {
        key: "fct_tickets",
        group: "marts",
        description: "One row per ticket.",
        kinds: [],
        jobs: ["dbt_build"],
        dependsOn: ["raw/helpdesk/pipe_helpdesk_raw"],
      },
      {
        key: "raw/helpdesk/pipe_helpdesk_raw",
        group: "helpdesk",
        description: "The help desk's tickets, loaded into raw_helpdesk.",
        kinds: ["dlt"],
        jobs: ["pipe_helpdesk_load"],
        dependsOn: [],
        last: {
          run: "0d2efb9b-af1a-488c-abdd-6b073f74199b",
          at: "2026-11-22T19:11:44.168Z",
          details: {
            commit: "0123456789abcdef",
            dataset: "raw_helpdesk",
            hosts: '["api.helpdesk.example"]',
            tables: '["tickets"]',
            rows: "250",
          },
        },
      },
    ]);
  });
});
