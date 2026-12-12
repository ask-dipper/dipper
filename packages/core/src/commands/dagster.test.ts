// dagster.job.list, dagster.sensor.list, and dagster.asset.list: what Dagster lists, for developers.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { dagsterReads } from "../dagster/client.ts";
import { startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import assets from "../dagster/fixtures/overview-assets.json" with { type: "json" };
import jobs from "../dagster/fixtures/overview-jobs.json" with { type: "json" };
import { runCommand } from "../registry.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com"; // a developer
const LI = "li@acme.com"; // an editor

let dagster: FakeDagster;

beforeEach(async () => {
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

const as = (email: string): Context => ({
  ...contextIn("/nowhere", email, CUBE),
  dagster: dagsterReads(dagster.url),
});

describe("dagster.job.list", () => {
  it("lists jobs load.list leaves out, with what starts them", async () => {
    dagster.replies.push({ body: jobs });
    const listed = await runCommand("dagster.job.list", {}, as(OMAR));
    expect(listed).toEqual({
      ok: true,
      result: [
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
      ],
    });
  });

  it("is for developers, and says so where there is no Dagster", async () => {
    const refused = await runCommand("dagster.job.list", {}, as(LI));
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const unset = await runCommand("dagster.job.list", {}, contextIn("/nowhere", OMAR, CUBE));
    expect(unset).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(dagster.received).toEqual([]);
  });
});

describe("dagster.sensor.list", () => {
  it("lists the sensors with how their last look went", async () => {
    dagster.replies.push({ body: jobs });
    const listed = await runCommand("dagster.sensor.list", {}, as(OMAR));
    expect(listed).toMatchObject({
      ok: true,
      result: [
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
      ],
    });
  });
});

describe("dagster.asset.list", () => {
  it("lists each asset, what it was built from and what its last run reported", async () => {
    dagster.replies.push({ body: assets });
    expect(await runCommand("dagster.asset.list", {}, as(OMAR))).toEqual({
      ok: true,
      result: [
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
      ],
    });
  });

  it("limits assets to those matching both the job and the group", async () => {
    dagster.replies.push({ body: assets });
    const listed = await runCommand("dagster.asset.list", { job: "pipe_helpdesk_load" }, as(OMAR));
    expect(listed).toMatchObject({
      ok: true,
      result: [{ key: "raw/helpdesk/pipe_helpdesk_raw", last: { details: { rows: "250" } } }],
    });
    dagster.replies.push({ body: assets });
    expect(
      await runCommand(
        "dagster.asset.list",
        { job: "pipe_helpdesk_load", group: "marts" },
        as(OMAR),
      ),
    ).toEqual({ ok: true, result: [] });
  });
});
