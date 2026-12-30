// routine.create and routine.preview with a preset check and a plain schedule, as the alert form sends
// them, in place of SQL and a cron line.
import { beforeEach, describe, expect, it } from "bun:test";
import { withRuns } from "../routines/history.ts";
import { RoutineView } from "../routines/schema.ts";
import { memoryRoutines } from "../routines/store.ts";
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

describe("a check's preset", () => {
  beforeEach(async () => {
    context = {
      ...fake.as("li@acme.com", await clientRepo(false)),
      routines: withRuns(memoryRoutines(), memoryWork()),
    };
    fake.members.set("everyone", [{ name: "orders.count", kind: "measure", title: "Orders" }]);
    fake.replies.push(counted, counted);
  });

  it("writes the SQL, the cron line and a name", async () => {
    const schedule = { every: "week", weekday: "monday", hour: 9 };
    expect(
      await runCommand("routine.create", { check: { query, preset }, schedule }, context),
    ).toMatchObject({
      ok: true,
      result: {
        name: "Orders falls below 50",
        check: { sql: SQL, channel: "inbox", note: null, options: {} },
        schedule: "0 9 * * 1",
        scheduleInWords: "Mondays at 9:00 AM",
      },
    });
  });

  it("keeps showing today's quiet-period end while the 5 AM check is held", async () => {
    const alertSettings = { quiet: { start: "22:00", end: "06:00" } };
    const daily = { check: { query, preset }, schedule: { every: "day", hour: 5 } };
    const made = await runCommand("routine.create", daily, { ...context, alertSettings });
    const { id, nextRunAt } = answer(RoutineView, made);
    // New York is five hours behind UTC. At 5:30 AM the scheduled check is still waiting.
    expect(nextRunAt).toBe("2026-11-19T11:00:00.000Z");
    const during = { ...context, alertSettings, now: () => new Date("2026-11-19T10:30:42.500Z") };
    expect(await runCommand("routine.get", { id }, during)).toMatchObject({
      ok: true,
      result: { nextRunAt },
    });
    expect(await runCommand("routine.list", {}, during)).toMatchObject({
      ok: true,
      result: [{ id, nextRunAt }],
    });

    // A new alert made after the scheduled check has no held run.
    const added = await runCommand("routine.create", { ...daily, name: "New" }, during);
    expect(answer(RoutineView, added).nextRunAt).toBe("2026-11-20T11:00:00.000Z");
  });

  it("previews without SQL", async () => {
    expect(await runCommand("routine.preview", { query, preset }, context)).toMatchObject({
      ok: true,
      result: { triggered: true, row: { value: 42, threshold: 50, triggered: true } },
    });
  });

  it("changes a check and schedule, and keeps its name", async () => {
    const check = { query, sql: "SELECT true AS triggered", note: "Look." };
    const first = { name: "Always", check, schedule: "0 8 * * *" };
    const made = await runCommand("routine.create", first, context);
    const { id } = answer(RoutineView, made);
    const changes = { id, check: { preset }, schedule: { every: "hour" } };
    expect(await runCommand("routine.update", changes, context)).toMatchObject({
      ok: true,
      result: { name: "Always", check: { sql: SQL, note: "Look." }, schedule: "0 * * * *" },
    });
  });

  it("lets an outside app on the analyst profile manage alerts, and no other routine", async () => {
    const outside = { ...context, surface: { name: "mcp", scope: "write" } } as const;
    const alert = { check: { query, preset }, schedule: "0 9 * * *" };
    const made = await runCommand("routine.create", alert, outside);
    const { id } = answer(RoutineView, made);
    expect(await runCommand("routine.pause", { id }, outside)).toMatchObject({ ok: true });
    const refused = {
      ok: false,
      error: { code: "forbidden", message: matching(/can change alerts/u) },
    };
    const asking = { name: "Why", schedule: "0 9 * * *", prompt: "Why?" };
    expect(await runCommand("routine.create", asking, outside)).toMatchObject(refused);
    expect(await runCommand("routine.update", { id, prompt: "Why?" }, outside)).toMatchObject(
      refused,
    );
    const own = answer(RoutineView, await runCommand("routine.create", asking, context));
    for (const name of ["routine.pause", "routine.resume", "routine.run", "routine.remove"]) {
      expect(await runCommand(name, { id: own.id }, outside)).toMatchObject(refused);
    }
    const developer = {
      ...outside,
      surface: { ...outside.surface, profile: "developer" },
    } as const;
    expect(await runCommand("routine.pause", { id: own.id }, developer)).toMatchObject({
      ok: true,
    });
  });

  it.each([
    [{ preset, sql: "SELECT true AS triggered" }, /one of preset, sql or newData, not more/u],
    [{}, /Give the check a condition/u],
    [{ sql: "SELECT true AS triggered" }, /Give the routine a name/u],
    [{ preset: { ...preset, measure: "orders.cogs" } }, /isn't in the query's measures/u],
  ])("refuses %j", async (condition, message) => {
    const named = "sql" in condition && !("preset" in condition) ? {} : { name: "Orders" };
    const input = { ...named, check: { query, ...condition }, schedule: "0 9 * * *" };
    expect(await runCommand("routine.create", input, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(message) },
    });
  });
});
