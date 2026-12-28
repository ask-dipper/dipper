// Made-up loads that stretch the Loads table: many connectors, long names, several schedules to a
// load, audits, and connector groups in each state a summary row can be in.
import type { LoadList } from "@dipper/core/browser";

type Load = LoadList["loads"][number];
type Schedule = Load["schedules"][number];
type Run = NonNullable<Load["lastRun"]>;

const NEXT = "2026-11-19T11:20:00.000Z";

const run = (id: string, status: Run["status"], seconds = 98): Run => {
  const startedAt = "2026-11-18T04:12:00.000Z";
  const endedAt = new Date(Date.parse(startedAt) + seconds * 1000).toISOString();
  return status === "running" || status === "queued"
    ? { id, status, startedAt }
    : { id, status, startedAt, endedAt };
};

const refresh = (over: Partial<Schedule> = {}): Schedule => ({
  name: "refresh",
  title: "Keep up to date",
  role: "refresh",
  when: "Daily at 6:20 AM",
  cron: "20 6 * * *",
  timeZone: "America/New_York",
  on: true,
  nextRunAt: NEXT,
  cadence: {
    setting: "schedule.refresh",
    allowed: ["hourly", "daily", "weekly"],
    current: "daily",
  },
  ...over,
});

const audit = (over: Partial<Schedule> = {}): Schedule => ({
  name: "weekly_audit",
  title: "Weekly audit",
  role: "weekly_audit",
  description: "Reread the last 30 days every Sunday.",
  when: "Sundays at 1:43 AM",
  cron: "43 1 * * 0",
  timeZone: "America/New_York",
  on: true,
  nextRunAt: "2026-11-22T06:43:00.000Z",
  ...over,
});

const load = (
  connector: { readonly name: string; readonly title: string },
  part: string,
  schedules: readonly Schedule[],
  over: Partial<Load> = {},
): Load => ({
  name: `${connector.name}_${part || "all"}_load`.toLowerCase(),
  title: part === "" ? connector.title : `${connector.title} ${part}`,
  location: "ingestion",
  origin: "library",
  connector,
  settings: [],
  schedules: [...schedules],
  ...over,
});

const tool = (name: string, title: string) => ({ name, title });
const BIGQUERY = tool("bigquery", "BigQuery");
const META = tool("meta_ads", "Meta Ads");
const EXTENSIV = tool("extensiv", "Extensiv");
const SQUARE = tool("square", "Square");
const warehouse = { connection: { name: "outlet", title: "Outlet Stores" } };

export const MANY_SOURCES: LoadList = {
  loads: [
    {
      name: "dbt_build",
      title: "Build models",
      location: "transformations",
      about: "Turns loaded data into the tables your numbers read.",
      settings: [],
      schedules: [],
      sensors: [{ name: "after_loads", title: "After loads", on: true }],
      lastRun: { id: "m-0", status: "queued" },
      usualSeconds: 96,
    },
    // An audit that hasn't run beside refreshes that have.
    load(
      BIGQUERY,
      "Outlet Stores Fulfillments",
      [refresh({ lastRun: run("m-1", "succeeded") }), audit()],
      {
        ...warehouse,
        byDay: true,
      },
    ),
    load(
      BIGQUERY,
      "Outlet Stores Orders",
      [refresh({ lastRun: run("m-2", "succeeded") })],
      warehouse,
    ),
    // A group with no run at all.
    load(EXTENSIV, "Orders", [refresh({ on: false })]),
    load(EXTENSIV, "Stock", [refresh({ on: false }), audit({ on: false })]),
    // An audit switched off, and a run under way.
    load(META, "Breakdowns", [refresh({ lastRun: run("m-3", "succeeded") }), audit({ on: false })]),
    load(META, "Insights", [refresh({ lastRun: run("m-4", "succeeded") })]),
    load(SQUARE, "Payments", [refresh({ lastRun: run("m-5", "running") })]),
    load(SQUARE, "Refunds", [refresh({ lastRun: run("m-6", "queued") })]),
    load(tool("bill", "BILL"), "", [refresh({ on: false })], { byDay: true }),
    load(
      tool("impact_radius", "Impact Radius"),
      "",
      [
        refresh({
          description: "Read today and yesterday of Impact actions.",
          lastRun: run("m-7", "failed"),
          usualSeconds: 4320,
        }),
        audit(),
      ],
      { byDay: true },
    ),
    load(
      tool("klaviyo", "Klaviyo"),
      "",
      [
        refresh({
          on: false,
          description: "Incrementally read today’s Klaviyo events, recovering missed days.",
        }),
        audit({
          name: "daily_audit",
          title: "Daily audit",
          role: "daily_audit",
          description:
            "Reload snapshot tables and reread the last 1 day of Klaviyo events once a day.",
          on: false,
        }),
        audit({ on: true, description: "Reload profile_ids, segment_members every Sunday." }),
      ],
      { byDay: true },
    ),
    load(tool("northbeam_touchpoints", "Northbeam Touchpoints"), "", [refresh({ on: false })], {
      byDay: true,
    }),
    load(tool("postscript_prequel", "Postscript Prequel"), "", [refresh({ on: false })], {
      byDay: true,
    }),
    load(tool("roster", "Roster"), "", [refresh({ lastRun: run("m-8", "succeeded", 3720) })], {
      byDay: true,
    }),
  ],
};
