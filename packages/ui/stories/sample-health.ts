// Made-up freshness and loads for the Data health page's stories and tests: Acme on the morning
// of November 18, 2026, in New York.
import type { Freshness, LoadList } from "@dipper/core/browser";
import type { HealthCommands } from "../src/client/stack-api.ts";

/** The time the page's stories and tests read "today" from. */
export const HEALTH_NOW = new Date("2026-11-18T14:20:00.000Z");

export const ACME_FRESHNESS: Freshness = {
  sources: [
    { source: "sheets.budget", cubes: ["budget"] },
    { source: "shopify.costs", completeUntil: "2026-11-17T05:00:00Z", cubes: ["margins"] },
    {
      source: "shopify.orders",
      completeUntil: "2026-11-18T14:00:00Z",
      cubes: ["margins", "orders", "sales"],
    },
    { source: "shopify.sessions", completeUntil: "2026-11-18T13:00:00Z", cubes: ["visits"] },
  ],
};

const SHOPIFY = { name: "shopify", title: "Shopify" };

/** The products load's last run, which failed. */
const FAILED = {
  id: "r-2",
  status: "failed",
  startedAt: "2026-11-18T06:30:00.000Z",
  endedAt: "2026-11-18T06:30:12.000Z",
} as const;

export const ACME_LOADS: LoadList = {
  loads: [
    {
      name: "klaviyo_load",
      title: "Klaviyo",
      location: "ingestion",
      origin: "library",
      connector: { name: "klaviyo", title: "Klaviyo" },
      description: "Load every profile, list, and campaign.",
      about: "Load every profile, list, and campaign.",
      settings: [],
      schedules: [
        {
          name: "klaviyo_refresh_schedule",
          title: "Keep up to date",
          when: "Daily at 6:12 AM",
          cron: "12 6 * * *",
          timeZone: "America/New_York",
          on: false,
          cadence: {
            setting: "sources.klaviyo.schedule.refresh",
            allowed: ["daily", "weekly"],
            current: "daily",
          },
        },
      ],
    },
    {
      name: "shopify_orders_dlt_load",
      title: "Shopify orders",
      location: "ingestion",
      origin: "library",
      connector: SHOPIFY,
      description: "Keep raw orders current: refresh from the cursor, or reread a window.",
      about: "Keep raw orders current.",
      byDay: true,
      settings: [{ name: "start", type: "text", required: false }],
      schedules: [
        {
          name: "shopify_orders_refresh_schedule",
          title: "Keep up to date",
          description: "Bring orders up to date.",
          when: "Every hour at :07",
          cron: "7 * * * *",
          timeZone: "America/New_York",
          on: true,
          nextRunAt: "2026-11-18T15:07:00.000Z",
          cadence: {
            setting: "sources.shopify_orders.schedule.refresh",
            allowed: ["every_5_minutes", "every_15_minutes", "hourly", "daily", "weekly"],
            current: "hourly",
          },
          lastRun: {
            id: "r-1",
            status: "succeeded",
            startedAt: "2026-11-18T14:07:02.000Z",
            endedAt: "2026-11-18T14:07:41.000Z",
          },
          usualSeconds: 41,
        },
        {
          name: "shopify_orders_lookback_schedule",
          title: "Nightly catch-up",
          description: "Reread the last day of orders.",
          when: "Daily at 1:41 AM",
          cron: "41 1 * * *",
          timeZone: "America/New_York",
          on: false,
          lastRun: {
            id: "r-0",
            status: "succeeded",
            startedAt: "2026-11-16T06:41:00.000Z",
            endedAt: "2026-11-16T06:43:10.000Z",
          },
          usualSeconds: 128,
        },
      ],
      lastRun: {
        id: "r-1",
        status: "succeeded",
        startedAt: "2026-11-18T14:07:02.000Z",
        endedAt: "2026-11-18T14:07:41.000Z",
      },
      nextRunAt: "2026-11-18T15:07:00.000Z",
    },
    {
      name: "shopify_products_dlt_load",
      title: "Shopify products",
      location: "ingestion",
      origin: "library",
      connector: SHOPIFY,
      description: "Load the catalog as it is now.",
      about: "Load the catalog as it is now.",
      settings: [],
      schedules: [
        {
          name: "shopify_products_refresh_schedule",
          title: "Keep up to date",
          when: "Daily at 1:30 AM",
          cron: "30 1 * * *",
          timeZone: "America/New_York",
          on: true,
          nextRunAt: "2026-11-19T06:30:00.000Z",
          lastRun: FAILED,
          usualSeconds: 14,
        },
      ],
      lastRun: FAILED,
      nextRunAt: "2026-11-19T06:30:00.000Z",
    },
    {
      name: "shopify_sessions_dlt_load",
      title: "Shopify sessions",
      location: "ingestion",
      origin: "library",
      connector: SHOPIFY,
      description: "Refresh yesterday, today, and the oldest missing day.",
      about: "Refresh yesterday, today, and the oldest missing day.",
      byDay: true,
      settings: [],
      schedules: [],
      lastRun: { id: "r-3", status: "running", startedAt: "2026-11-18T14:19:00.000Z" },
    },
    {
      name: "dbt_build",
      title: "Build models",
      location: "transformations",
      about: "Turns loaded data into the tables your numbers read.",
      settings: [],
      schedules: [],
      sensors: [{ name: "dbt_build_after_loads", title: "After loads", on: true }],
      lastRun: {
        id: "r-4",
        status: "succeeded",
        startedAt: "2026-11-18T14:08:00.000Z",
        endedAt: "2026-11-18T14:08:54.000Z",
      },
      usualSeconds: 52,
    },
  ],
};

/** Acme's loads on a Dagster that starts them and keeps their schedules to itself. */
export const START_ONLY_LOADS: LoadList = {
  loads: ACME_LOADS.loads.map((load) => ({
    ...load,
    schedules: load.schedules.map((schedule) => ({ ...schedule, switchable: false as const })),
  })),
};

/** When a sample schedule runs at each cadence, as Pipelines would set it. */
const SAMPLE_TIMES: Readonly<Record<string, { readonly when: string; readonly cron: string }>> = {
  every_5_minutes: { when: "Every 5 minutes", cron: "*/5 * * * *" },
  every_15_minutes: { when: "Every 15 minutes", cron: "*/15 * * * *" },
  hourly: { when: "Every hour at :07", cron: "7 * * * *" },
  daily: { when: "Daily at 6:07 AM", cron: "7 6 * * *" },
  weekly: { when: "Mondays at 6:07 AM", cron: "7 6 * * 1" },
};

type OneSchedule = LoadList["loads"][number]["schedules"][number];

/** Each test or story gets its own loads, so a later read or write sees the earlier changes. */
export function sampleLoads(): Pick<HealthCommands, "listLoads" | "switchSchedule" | "setCadence"> {
  let current = ACME_LOADS;
  const edit = (load: string, schedule: string, change: (each: OneSchedule) => OneSchedule) => {
    const found = current.loads.find((each) => each.name === load);
    if (found === undefined) {
      throw new Error(`The sample data has no load ${load}.`);
    }
    const updated = {
      ...found,
      schedules: found.schedules.map((each) => (each.name === schedule ? change(each) : each)),
    };
    current = { ...current, loads: current.loads.map((each) => (each === found ? updated : each)) };
    return updated;
  };
  return {
    listLoads: async () => Promise.resolve(current),
    switchSchedule: async (load, schedule, on) =>
      Promise.resolve(edit(load, schedule, (each) => ({ ...each, on }))),
    setCadence: async (load, schedule, cadence) => {
      const times = SAMPLE_TIMES[cadence];
      if (times === undefined) {
        throw new Error(`The sample data can't run ${load} ${cadence}.`);
      }
      return Promise.resolve(
        edit(load, schedule, (each) =>
          each.cadence === undefined
            ? each
            : { ...each, ...times, cadence: { ...each.cadence, current: cadence } },
        ),
      );
    },
  };
}
