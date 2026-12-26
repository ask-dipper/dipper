// alert.create and alert.preview with a preset check and a plain schedule, as the alert form sends
// them, in place of SQL and a cron line.
import { beforeEach, describe, expect, it } from "bun:test";
import { AlertView } from "../alerts/schema.ts";
import { withAlertRuns } from "../alerts/history.ts";
import { memoryAlerts } from "../alerts/store.ts";
import { memoryWork } from "../kernel/store.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { clientRepo } from "../test/client-repo.ts";
import { matching } from "../test/matching.ts";

const fake = salesCube();
let context: Context;

const query = { measures: ["orders.count"] };
const preset = { measure: "orders.count", comparison: "below", threshold: 50 };
const SQL =
  "SELECT orders_count AS value,\n  50 AS threshold,\n  coalesce(orders_count < 50, false) AS triggered\nFROM result";

/** What Cube answers: one row, with 42 orders. */
const counted = {
  annotation: {
    measures: { "orders.count": { type: "number", title: "Orders" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "42" }],
};

describe("an alert's preset", () => {
  beforeEach(async () => {
    context = {
      ...fake.as("li@acme.com", await clientRepo(false)),
      alerts: withAlertRuns(memoryAlerts(), memoryWork()),
    };
    fake.members.set("everyone", [{ name: "orders.count", kind: "measure", title: "Orders" }]);
    fake.replies.push(counted, counted);
  });

  it("writes the SQL, the cron line and a name", async () => {
    const schedule = { every: "week", weekday: "monday", hour: 9 };
    expect(await runCommand("alert.create", { query, preset, schedule }, context)).toMatchObject({
      ok: true,
      result: {
        name: "Orders falls below 50",
        sql: SQL,
        schedule: "0 9 * * 1",
        scheduleInWords: "Mondays at 9:00 AM",
      },
    });
  });

  it("keeps showing today's quiet-period end while the 5 AM check is held", async () => {
    const alertSettings = { quiet: { start: "22:00", end: "06:00" } };
    const daily = { query, preset, schedule: { every: "day", hour: 5 } };
    const made = await runCommand("alert.create", daily, { ...context, alertSettings });
    const { id, nextRunAt } = answer(AlertView, made);
    // New York is five hours behind UTC. At 5:30 AM the scheduled check is still waiting.
    expect(nextRunAt).toBe("2026-11-19T11:00:00.000Z");
    const during = { ...context, alertSettings, now: () => new Date("2026-11-19T10:30:42.500Z") };
    expect(await runCommand("alert.get", { id }, during)).toMatchObject({
      ok: true,
      result: { nextRunAt },
    });
    expect(await runCommand("alert.list", {}, during)).toMatchObject({
      ok: true,
      result: [{ id, nextRunAt }],
    });

    // A new alert made after the scheduled check has no held run.
    const added = await runCommand("alert.create", { ...daily, name: "New" }, during);
    expect(answer(AlertView, added).nextRunAt).toBe("2026-11-20T11:00:00.000Z");
  });

  it("previews without SQL", async () => {
    expect(await runCommand("alert.preview", { query, preset }, context)).toMatchObject({
      ok: true,
      result: { triggered: true, row: { value: 42, threshold: 50, triggered: true } },
    });
  });

  it("changes an alert's check and schedule, and keeps its name", async () => {
    const first = { name: "Always", query, sql: "SELECT true AS triggered", schedule: "0 8 * * *" };
    const made = await runCommand("alert.create", first, context);
    const { id } = answer(AlertView, made);
    const changes = { id, preset, schedule: { every: "hour" } };
    expect(await runCommand("alert.update", changes, context)).toMatchObject({
      ok: true,
      result: { name: "Always", sql: SQL, schedule: "0 * * * *" },
    });
  });

  it.each([
    [{ preset, sql: "SELECT true AS triggered" }, /as preset or as sql, not both/u],
    [{ name: "Orders" }, /Give the alert a check/u],
    [{ sql: "SELECT true AS triggered" }, /Give the alert a name/u],
    [{ preset: { ...preset, measure: "orders.cogs" } }, /isn't in the query's measures/u],
  ])("refuses %j", async (check, message) => {
    const input = { query, schedule: "0 9 * * *", ...check };
    expect(await runCommand("alert.create", input, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(message) },
    });
  });
});
