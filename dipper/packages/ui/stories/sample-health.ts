// Made-up loads for the Data health page's stories and tests: Acme on the morning
// of November 18, 2026, in New York.
import { presetChanges, type CheckTables, type LoadList } from "@dipper/core/browser";
import type { HealthCommands } from "../src/client/stack-api.ts";

/** The time the page's stories and tests read "today" from. */
export const HEALTH_NOW = new Date("2026-11-18T14:20:00.000Z");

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

/** When a sample schedule runs at each cadence, as Dipper Connectors would set it. */
const SAMPLE_TIMES: Readonly<Record<string, { readonly when: string; readonly cron: string }>> = {
  every_5_minutes: { when: "Every 5 minutes", cron: "*/5 * * * *" },
  every_15_minutes: { when: "Every 15 minutes", cron: "*/15 * * * *" },
  hourly: { when: "Every hour at :07", cron: "7 * * * *" },
  daily: { when: "Daily at 6:07 AM", cron: "7 6 * * *" },
  weekly: { when: "Mondays at 6:07 AM", cron: "7 6 * * 1" },
};

type OneSchedule = LoadList["loads"][number]["schedules"][number];

/** Each test or story gets its own loads, so a later read or write sees the earlier changes. */
export function sampleLoads(): Pick<
  HealthCommands,
  "listLoads" | "switchSchedule" | "previewSchedules" | "applySchedules"
> {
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
    previewSchedules: async () => Promise.resolve({ version: "sample", changes: [] }),
    // The sample changes only how often a schedule runs.
    applySchedules: async (request) => {
      const changed = presetChanges(request).flatMap((change) => {
        const cadence = "cadence" in change ? change.cadence : undefined;
        const times = cadence === undefined ? undefined : SAMPLE_TIMES[cadence];
        if (cadence === undefined || times === undefined) {
          return [];
        }
        edit(change.load, change.schedule, (each) =>
          each.cadence === undefined
            ? each
            : { ...each, ...times, cadence: { ...each.cadence, current: cadence } },
        );
        return [change.schedule];
      });
      return Promise.resolve({ changed });
    },
  };
}

/** What checks left in the warehouse, one in each state. */
export const SAMPLE_CHECK_TABLES: CheckTables = {
  asOf: "2026-11-18T12:00:00.000Z",
  deletes: true,
  checks: [
    {
      namespace: "production_check_project_2f9c",
      state: "unmatched",
      bytes: 40_900_000_000,
    },
    {
      namespace: "production_check_fct_refunds",
      name: "fct_refunds",
      state: "kept",
      run: "sample-check-refunds",
      status: "failed",
      endedAt: "2026-11-15T16:20:00.000Z",
      expiresAt: "2026-11-24T16:20:00.000Z",
      bytes: 6_200_000_000,
    },
    {
      namespace: "production_check_dim_customers",
      name: "dim_customers",
      state: "expired",
      run: "sample-check-customers",
      status: "canceled",
      endedAt: "2026-11-18T09:05:00.000Z",
      bytes: 1_640_000_000,
    },
    {
      namespace: "production_check_fct_orders",
      name: "fct_orders",
      state: "recent",
      run: "sample-check-orders",
      status: "succeeded",
      endedAt: "2026-11-18T10:40:00.000Z",
      expiresAt: "2026-11-19T10:40:00.000Z",
      bytes: 820_000_000,
    },
    {
      namespace: "production_check_dim_products",
      name: "dim_products",
      state: "active",
      bytes: 48_000_000,
    },
  ],
};
