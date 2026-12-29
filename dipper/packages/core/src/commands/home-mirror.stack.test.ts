// Refreshes the Home mirror against the real Cube in the local stack (compose.yaml), with Acme's
// model and its dipper.config.yaml, into a DuckDB file as the web server keeps it, and reads Home's
// tiles back from it. `pnpm test:stack` starts the stack first.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { readClientConfig } from "../client-config/file.ts";
import { refreshHomeMirror, refreshIsDue } from "../home/mirror/refresh.ts";
import type { HomeMirror } from "../home/mirror/store.ts";
import { DEFAULT_HOME_RANGE, type HomeRange } from "../model/metric-result.ts";
import { runCommand } from "../registry.ts";
import { duckdbMirror } from "../home/mirror/duckdb.ts";
import { addDays, startOf } from "../dates/calendar.ts";
import { dayOf, readTile } from "../home/tile.ts";
import { memoryHomeDesks } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";

const config = readTestStack();

const homeDesks = memoryHomeDesks();
let dir: string;
let homeMirror: HomeMirror;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "home-mirror-"));
  homeMirror = await duckdbMirror(join(dir, "home-mirror.duckdb"));
});

afterAll(async () => {
  homeMirror.close();
  await rm(dir, { recursive: true, force: true });
});

/** Runs a command as the person, with the mirror or without it. */
async function run(email: string, name: string, input: unknown, mirrored: boolean) {
  const context = await contextFor(config, email, { name: "cli", via: "process", scope: "write" });
  return runCommand(name, input, { ...context, homeDesks, ...(mirrored ? { homeMirror } : {}) });
}

describe("the Home mirror against Cube", () => {
  it("reads each of Acme's metrics for Home, for the default days and a person's own", async () => {
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    await homeDesks.save("priya@acme.com", 0, {
      layout: initialLayout([], context.homeMetrics ?? []),
      pins: [],
      chosen: false,
      range: {
        operator: "in_last",
        unit: "week",
        count: 4,
        completed: true,
        compare: "previous_period",
      },
    });
    const refreshed = await refreshHomeMirror({ ...context, homeDesks, homeMirror });
    // Four metrics over 7d and 30d completed days (Home + Pulse), and again over Priya's 4 weeks.
    expect(refreshed).toEqual({ tiles: 12, failed: 0 });
    expect(await homeMirror.refreshedAt()).toBeDefined();
    const { homeRefresh, timezone } = await readClientConfig(config.repoDir);
    const schedule = { cron: homeRefresh, timezone };
    expect(await refreshIsDue(homeMirror, schedule, new Date())).toBe(false);
  });

  it("answers home.metric.run from the mirror as Cube answers it", async () => {
    for (const email of ["sam@acme.com", "priya@acme.com"]) {
      const input = { metric: "sales.net_revenue" };
      const fromMirror = await run(email, "home.metric.run", input, true);
      const fromCube = await run(email, "home.metric.run", input, false);
      expect(fromMirror.ok).toBe(true);
      expect(fromMirror).toEqual(fromCube);
    }
  });
});

it("refreshes the team's starting numbers instead of the configured defaults, plus personal choices", async () => {
  const context = await contextFor(config, "sam@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const layout = initialLayout([], ["orders.count"]);
  const arranged = memoryHomeDesks();
  await arranged.save("", 0, { layout, pins: [], chosen: false });
  const range = {
    operator: "in_last",
    unit: "week",
    count: 3,
    completed: true,
    compare: "previous_period",
  } as const;
  await arranged.save("sam@acme.com", 0, { layout, pins: [], chosen: true, range });
  const refreshed = await refreshHomeMirror({ ...context, homeDesks: arranged, homeMirror });
  expect(refreshed).toEqual({ tiles: 3, failed: 0 });
  for (const days of [DEFAULT_HOME_RANGE, range]) {
    const key = { metric: "orders.count", range: days, today: dayOf(context).today };
    expect(await homeMirror.get(key)).toBeDefined();
  }
});

it("reads a tile over every kind of date filter, and compares where the filter can", async () => {
  const context = await contextFor(config, "sam@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const compare = "previous_period";
  const day = addDays(dayOf(context).today, -40);
  const compared: HomeRange[] = [
    { operator: "in_last", count: 90, unit: "day", compare },
    { operator: "in_last", count: 2, unit: "quarter", completed: true, compare },
    { operator: "between", start: day, end: addDays(day, 9), compare: "same_period_last_year" },
    { operator: "is", unit: "month", values: [startOf(day, "month", "monday")], compare },
    { operator: "on", date: day, compare: "same_weekdays_last_year" },
  ];
  const alone: HomeRange[] = [
    null,
    { operator: "in_last", count: 7, unit: "day" },
    { operator: "in_current", unit: "year" },
    { operator: "not_in_last", count: 1, unit: "month", compare },
    { operator: "on_or_after", date: day, compare },
    { operator: "before", date: day },
    { operator: "is_not", unit: "year", values: ["2020-01-01"] },
    { operator: "is_not_null" },
  ];
  for (const range of [...compared, ...alone]) {
    const { result } = await readTile(context, "orders.count", range);
    expect(result.current.rows).toHaveLength(1);
    expect(result.trend.current.length).toBeGreaterThan(0);
    expect(result.trend.current.length).toBeLessThanOrEqual(100);
    expect(result.comparison !== null).toBe(compared.includes(range));
  }
});
