import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { dagsterPorts } from "../dagster/client.ts";
import { startFakeDagster } from "../dagster/fake.ts";
import type { Context } from "../command.ts";
import type { Calendar } from "../loads/calendar.ts";
import { calendarPlan } from "../loads/calendar-plan.ts";
import type { Load } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { clientRepoWith, contextIn } from "./client-repo.ts";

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

it("shows Dagster's failed location and recovery instead of reporting no loads", async () => {
  const { context } = await setup({ rules: [] });
  const fake = await startFakeDagster();
  const message =
    "client.yaml: sources.orders.schedule.audits.daily.calendar.rules must keep an audit time";
  const data = {
    repositoriesOrError: { __typename: "RepositoryConnection", nodes: [] },
    workspaceOrError: {
      __typename: "Workspace",
      locationEntries: [
        {
          name: "ingestion",
          locationOrLoadError: {
            __typename: "PythonError",
            message: "Load failed",
            causes: [{ message }],
          },
        },
      ],
    },
  };
  try {
    fake.replyTo = () => ({ body: { data } });
    const as = { ...context, ...dagsterPorts(fake.url) };
    const changes = [{ ...target, reset: true }];
    for (const result of [
      await runCommand("load.list", {}, as),
      await runCommand("load.schedule.preview", { changes }, as),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: "upstream" } });
      expect(!result.ok && result.error.message).toContain(message);
      expect(!result.ok && result.error.message).toMatch(/restore.*previous.*repair.*upgrade/i);
    }
    expect(fake.received[0]?.query).toContain("workspaceOrError");
  } finally {
    fake.close();
  }
});
