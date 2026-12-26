import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { dagsterPorts } from "../dagster/client.ts";
import { startFakeDagster } from "../dagster/fake.ts";
import type { Context } from "../command.ts";
import { baseWindow, type Calendar } from "../loads/calendar.ts";
import { calendarPlan } from "../loads/calendar-plan.ts";
import type { Load } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { clientRepoWith, contextIn } from "../test/client-repo.ts";

const cube = fakeCube();
const target = { load: "orders_load", schedule: "orders_daily_audit" };
const cron = "0 6 * * *";
const unexpected = (): never => {
  throw new Error("Unexpected Dagster mutation");
};

async function setup(value: Calendar) {
  const before = `sources:\n  orders:\n    schedule:\n      refresh: hourly\n      audits:\n        daily:\n          calendar: ${JSON.stringify(value)}\n`;
  const repoDir = await clientRepoWith("client.yaml", before, true);
  const load: Load = {
    name: target.load,
    title: "Orders",
    location: "acme",
    jobRole: "load",
    settings: [],
    schedules: [
      {
        name: target.schedule,
        title: "Daily audit",
        role: "daily_audit",
        on: true,
        when: "Daily",
        cron,
        timeSetting: "sources.orders.schedule.audits.daily.at",
        calendar: { cron, zone: "UTC", value },
      },
    ],
  };
  const context: Context = {
    ...contextIn(repoDir, "omar@acme.com", cube.cube),
    loads: {
      list: async () => Promise.resolve([load]),
      locations: unexpected,
      start: unexpected,
      switchSchedule: unexpected,
      reload: async () => Promise.resolve({ ok: true }),
    },
  };
  return { context, before, load };
}

it("refuses to empty or disable an audit, but can still pause it", async () => {
  const { context, before } = await setup({ rules: [{ start: "08:00" }] });
  for (const rules of [[], [{ start: "08:00", enabled: false }]]) {
    const changes = [{ ...target, calendar: { rules } }];
    const preview = await runCommand("load.schedule.preview", { changes }, context);
    expect(preview).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(!preview.ok && preview.error.message).toMatch(/audit.*enable.*pause/i);
  }
  const pauseUntil = "2026-12-01T00:00:00Z";
  const plan = await calendarPlan(context, { changes: [{ ...target, pauseUntil }] }, before);
  expect(plan.text).toContain(pauseUntil);
});

it("repairs an empty audit on the previous Connectors release but refuses to undo the repair", async () => {
  const { context, before, load } = await setup({ rules: [] });
  const calendar = { rules: [{ start: "07:00" }] };
  const changes = [{ ...target, calendar }];
  const plan = await calendarPlan(context, { changes }, before);
  const version = plan.preview.version;
  expect(await runCommand("load.schedule.apply", { changes, version }, context)).toMatchObject({
    ok: true,
  });
  for (const schedule of load.schedules) {
    schedule.calendar = { cron, zone: "UTC", value: calendar };
  }
  const undo = await runCommand("load.schedule.apply", { undo: "latest", version }, context);
  expect(undo).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(!undo.ok && undo.error.message).toMatch(/undo.*audit.*enable/i);
  expect(await readFile(join(context.repoDir, "client.yaml"), "utf8")).toBe(plan.text);
});

it("rechecks a saved pre-upgrade plan before writing", async () => {
  const { context, before } = await setup({ rules: [{ start: "08:00" }] });
  const changes = [{ ...target, calendar: { rules: [] } }];
  const version = "70f60ffe2dd2e5948e777590676d447160fcdbacf4b532b311c3f9bf9cd18884";
  const result = await runCommand("load.schedule.apply", { changes, version }, context);
  expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(await readFile(join(context.repoDir, "client.yaml"), "utf8")).toBe(before);
});

const setting = "sources.orders.schedule.audits.daily.calendar.rules";
const login = "fake-login";
const password = "fake-pass";
const connection = `postgresql://user:${login}@db/lake password=${password}`;
const failed = (name: string, message: string) => ({
  name,
  locationOrLoadError: { __typename: "PythonError", message: "Load failed", causes: [{ message }] },
});
const healthy = {
  name: "reporting",
  location: { name: "reports" },
  partitionSets: [],
  pipelines: [
    {
      name: "pipe_report_load",
      tags: [{ key: "analytics/startable", value: "true" }],
      solidHandles: [],
    },
  ],
  schedules: [],
};

it.each([true, false])(
  "reports each failed location alongside healthy loads (healthy: %s)",
  async (partial) => {
    const { context } = await setup({ rules: [] });
    const fake = await startFakeDagster();
    const issue = failed(
      "ingestion",
      `client.yaml: ${setting} must keep an audit time. ${connection}`,
    );
    const other = failed("build", `Cannot connect: ${connection}`);
    const data = {
      repositoriesOrError: { __typename: "RepositoryConnection", nodes: partial ? [healthy] : [] },
      workspaceOrError: { locationEntries: [other, issue] },
    };
    try {
      const none = { __typename: "Runs", results: [] };
      fake.replyTo = (query) => {
        const lookups = query.includes("RunsOfEach") ? { f0: none } : { runsOrError: none };
        return { body: { data: query.includes("query Loads") ? data : lookups } };
      };
      const as = { ...context, ...dagsterPorts(fake.url) };
      const viewer = { ...contextIn(context.repoDir, "sam@acme.com", cube.cube), loads: as.loads };
      const list = await runCommand("load.list", {}, viewer);
      expect(list).toMatchObject({
        ok: true,
        result: {
          loads: partial ? [{ name: "pipe_report_load" }] : [],
          failedLocations: [{ location: "build" }, { location: "ingestion" }],
        },
      });
      const changes = [{ ...target, reset: true }];
      const preview = await runCommand("load.schedule.preview", { changes }, as);
      expect(preview).toMatchObject({ ok: false, error: { code: "upstream" } });
      for (const result of [list, preview]) {
        const text = JSON.stringify(result);
        expect(text).toContain(setting);
        expect(text).toContain("Cannot connect");
        expect(text).toMatch(/restore.*previous.*repair.*upgrade/i);
        expect(text).not.toMatch(/fake-login|fake-pass/);
        expect(text.match(/restore the previous/gi)).toHaveLength(1);
      }
      expect(fake.received[0]?.query).toContain("workspaceOrError");
    } finally {
      fake.close();
    }
  },
);

it("masks credentials but preserves the exact audit setting on reload", async () => {
  const fake = await startFakeDagster();
  try {
    const locationOrLoadError = failed(
      "ingestion",
      `${setting}: ${connection}`,
    ).locationOrLoadError;
    const entry = { name: "ingestion", versionKey: "old", displayMetadata: [] };
    fake.replies.push({
      body: { data: { workspaceOrError: { locationEntries: [entry] } } },
    });
    fake.replies.push({
      body: { data: { reloaded: { __typename: "WorkspaceLocationEntry", locationOrLoadError } } },
    });
    const result = await dagsterPorts(fake.url).loads.reload({
      location: "ingestion",
      settled: () => false,
    });
    expect(!result.ok && result.reason).toContain(setting);
    expect(!result.ok && result.reason).not.toMatch(/fake-login|fake-pass/);
  } finally {
    fake.close();
  }
});

it("reads any step that fills an hour evenly from a schedule's cron line", () => {
  expect(baseWindow("3-59/10 * * * *")).toEqual({ start: "00:03", everyMinutes: 10 });
  for (const step of [0, 7, 60]) {
    expect(() => baseWindow(`0-59/${String(step)} * * * *`)).toThrow("no editable base time");
  }
});
