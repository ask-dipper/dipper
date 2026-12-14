import { describe, expect, it, vi } from "bun:test";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const ORDERS: Load = {
  name: "shop_orders_load",
  title: "Shop orders",
  location: "ingestion",
  description: "Keep raw orders current.",
  settings: [{ name: "start", type: "text", required: false }],
  schedules: [
    {
      name: "shop_orders_refresh_schedule",
      title: "Refresh",
      when: "Every hour at :07",
      cron: "7 * * * *",
      on: false,
    },
  ],
  lastRun: { id: "r-1", status: "succeeded", startedAt: "2026-11-17T03:01:05.216Z" },
};
const RUN = { id: "r-2", status: "queued" as const };

function runner() {
  return {
    list: vi.fn<LoadRunner["list"]>().mockResolvedValue([ORDERS]),
    locations: vi.fn<LoadRunner["locations"]>().mockResolvedValue(["ingestion"]),
    start: vi.fn<LoadRunner["start"]>().mockResolvedValue(RUN),
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>().mockResolvedValue(ORDERS),
    reload: vi.fn<LoadRunner["reload"]>().mockResolvedValue({ ok: true }),
  };
}

/** A person's context with the loads, as a surface that isn't the CLI names itself. */
const as = (email: string, loads: LoadRunner) => ({
  ...contextIn("/nowhere", email, CUBE),
  loads,
});

describe("load.list", () => {
  it("lists the loads for a viewer", async () => {
    const loads = runner();
    expect(await runCommand("load.list", {}, as("sam@acme.com", loads))).toEqual({
      ok: true,
      result: { loads: [ORDERS] },
    });
  });

  it("lists only the dbt build and source loads, never another job Dagster marks startable", async () => {
    const loads = runner();
    const job = (name: string): Load => ({ ...ORDERS, name, title: name, schedules: [] });
    loads.list.mockResolvedValue([
      job("bigquery_estimate"),
      job("dbt_build"),
      job("lake_move"),
      job("lake_rollback"),
      ORDERS,
      job("a_maintenance_job_pipelines_adds_later"),
    ]);
    // toMatchObject holds arrays to their length, so a third load fails it.
    expect(await runCommand("load.list", {}, as("sam@acme.com", loads))).toMatchObject({
      ok: true,
      result: { loads: [{ name: "dbt_build" }, { name: "shop_orders_load" }] },
    });
  });
});

describe("load.start", () => {
  const input = { load: "shop_orders_load", settings: { start: "2026-11-01T00:00:00+00:00" } };

  it.each(["omar@acme.com"])(
    "starts the load for a developer (%s), tagged with who started it and where",
    async (email) => {
      const loads = runner();
      const context = as(email, loads);
      expect(await runCommand("load.start", input, context)).toEqual({
        ok: true,
        result: { run: RUN },
      });
      expect(loads.start).toHaveBeenCalledWith(
        {
          load: "shop_orders_load",
          settings: { start: "2026-11-01T00:00:00+00:00" },
          tags: { "dipper/started-by": email, "dipper/surface": context.surface.name },
        },
        undefined,
      );
    },
  );

  it("starts the run one of the load's schedules would start now", async () => {
    const loads = runner();
    const asked = { load: "shop_orders_load", schedule: "shop_orders_refresh_schedule" };
    expect(await runCommand("load.start", asked, as("omar@acme.com", loads))).toMatchObject({
      ok: true,
    });
    expect(loads.start.mock.calls[0]?.[0]).toMatchObject({ ...asked, settings: {} });
  });

  it("refuses settings beside a schedule, whose run brings its own, and starts nothing", async () => {
    const loads = runner();
    expect(
      await runCommand(
        "load.start",
        { ...input, schedule: "shop_orders_refresh_schedule" },
        as("omar@acme.com", loads),
      ),
    ).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message: "Give settings or a schedule, not both: a schedule's run brings its own settings.",
      },
    });
    expect(loads.start).not.toHaveBeenCalled();
  });

  it("starts a load with no settings", async () => {
    const loads = runner();
    await runCommand("load.start", { load: "shop_orders_load" }, as("omar@acme.com", loads));
    expect(loads.start.mock.calls[0]?.[0].settings).toEqual({});
  });

  it.each(["sam@acme.com", "li@acme.com", "ana@acme.com", "nia@acme.com", "maya@acme.com"])(
    "refuses anyone without the developer role, an admin included (%s), and starts nothing",
    async (email) => {
      const loads = runner();
      expect(await runCommand("load.start", input, as(email, loads))).toEqual({
        ok: false,
        error: { code: "forbidden", message: "load.start needs the developer role or higher." },
      });
      expect(loads.start).not.toHaveBeenCalled();
    },
  );

  it("refuses before it says loads aren't set up", async () => {
    const context = contextIn("/nowhere", "sam@acme.com", CUBE);
    expect(await runCommand("load.start", input, context)).toMatchObject({
      error: { code: "forbidden" },
    });
    const omar = contextIn("/nowhere", "omar@acme.com", CUBE);
    expect(await runCommand("load.start", input, omar)).toMatchObject({
      error: { code: "not_set_up" },
    });
  });

  it("refuses a setting that is a list or an object", async () => {
    const loads = runner();
    const nested = { load: "shop_orders_load", settings: { start: ["2026-11-01"] } };
    expect(await runCommand("load.start", nested, as("omar@acme.com", loads))).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(loads.start).not.toHaveBeenCalled();
  });
});

describe("load.schedule", () => {
  const input = { load: "shop_orders_load", schedule: "shop_orders_refresh_schedule", on: true };

  it.each(["omar@acme.com"])(
    "switches the schedule for a developer (%s), and answers with the load",
    async (email) => {
      const loads = runner();
      expect(await runCommand("load.schedule", input, as(email, loads))).toEqual({
        ok: true,
        result: { load: ORDERS },
      });
      expect(loads.switchSchedule).toHaveBeenCalledWith(input, undefined);
    },
  );

  it.each(["sam@acme.com", "li@acme.com", "ana@acme.com", "nia@acme.com", "maya@acme.com"])(
    "refuses anyone without the developer role, an admin included (%s), and switches nothing",
    async (email) => {
      const loads = runner();
      expect(await runCommand("load.schedule", input, as(email, loads))).toEqual({
        ok: false,
        error: { code: "forbidden", message: "load.schedule needs the developer role or higher." },
      });
      expect(loads.switchSchedule).not.toHaveBeenCalled();
    },
  );

  it("needs on to be true or false", async () => {
    const loads = runner();
    const wrong = { ...input, on: "yes" };
    expect(await runCommand("load.schedule", wrong, as("omar@acme.com", loads))).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(loads.switchSchedule).not.toHaveBeenCalled();
  });

  it("couples role-tagged sibling schedules on the same job while keeping untagged schedules independent", async () => {
    const paired: Load = {
      ...ORDERS,
      schedules: [
        {
          name: "shop_orders_refresh_schedule",
          title: "Keep up to date",
          role: "refresh",
          when: "Every hour at :07",
          cron: "7 * * * *",
          on: false,
        },
        {
          name: "shop_orders_daily_audit_schedule",
          title: "Daily audit",
          role: "daily_audit",
          when: "Daily at 6:00 AM",
          cron: "0 6 * * *",
          on: false,
        },
        {
          name: "shop_orders_custom_schedule",
          title: "Custom",
          when: "Weekly on Sunday at 1:00 AM",
          cron: "0 1 * * 0",
          on: false,
        },
      ],
    };
    const afterRefresh: Load = {
      ...paired,
      schedules: paired.schedules.map((s) =>
        s.name === "shop_orders_refresh_schedule" ? { ...s, on: true } : s,
      ),
    };
    const afterAudit: Load = {
      ...paired,
      schedules: paired.schedules.map((s) => (s.role !== undefined ? { ...s, on: true } : s)),
    };
    const loads = runner();
    loads.switchSchedule.mockResolvedValueOnce(afterRefresh).mockResolvedValueOnce(afterAudit);

    const res = await runCommand(
      "load.schedule",
      { load: "shop_orders_load", schedule: "shop_orders_refresh_schedule", on: true },
      as("omar@acme.com", loads),
    );
    expect(res).toEqual({ ok: true, result: { load: afterAudit } });
    expect(loads.switchSchedule).toHaveBeenNthCalledWith(
      1,
      { load: "shop_orders_load", schedule: "shop_orders_refresh_schedule", on: true },
      undefined,
    );
    expect(loads.switchSchedule).toHaveBeenNthCalledWith(
      2,
      { load: "shop_orders_load", schedule: "shop_orders_daily_audit_schedule", on: true },
      undefined,
    );
  });
});
