// Made-up data for stories: Acme's weekly sales, small enough to read in one look. Stories pass
// these in as props, or through `sampleApi` where a page fetches for itself.
import type {
  App,
  AppSummary,
  Column,
  DatasetResult,
  Event,
  PinnedApp,
  RecentApp,
} from "@dipper/core/browser";
import type { Api, Session } from "../src/client/api.ts";
import { appSummary, CALENDAR, fakeApi } from "../test/client/fake-api.ts";
import { ACME_CUBES, sampleQuery } from "./sample-data.ts";
import { sampleLoads } from "./sample-health.ts";
import { sampleHistory } from "./sample-history.ts";
import { SAMPLE_BUILDS } from "./sample-builds.ts";
import { SAMPLE_LINEAGE } from "./sample-lineage.ts";
import { ACME_RUNS, cancelSampleRun, getSampleRun } from "./sample-runs.ts";
import { sampleRules } from "./sample-rule.ts";
import { sampleHome } from "./sample-home-metrics.ts";
import { ACME_METRICS, ACME_TERMS } from "./sample-metrics.ts";
import { sampleModels } from "./sample-models.ts";
import { ACME_SKILLS } from "./sample-skills.ts";

type Rows = DatasetResult["current"]["rows"];

export const REVENUE: Column = {
  name: "sales.net_revenue",
  title: "Sales Net Revenue",
  shortTitle: "Net Revenue",
  type: "number",
  format: "currency",
  aggType: "sum",
  better: "higher",
};
export const RETURNS: Column = {
  name: "sales.returns",
  title: "Sales Returns",
  shortTitle: "Returns",
  type: "number",
  format: "currency",
  aggType: "sum",
};
export const ORDERS: Column = {
  name: "orders.count",
  title: "Orders Count",
  shortTitle: "Count",
  type: "number",
  better: "higher",
};
const WEEK: Column = {
  name: "sales.happened_at.week",
  title: "Sales Happened at",
  shortTitle: "Happened at",
  type: "time",
};
export const CHANNEL: Column = {
  name: "sales.sales_channel",
  title: "Sales Sales Channel",
  shortTitle: "Sales Channel",
  type: "string",
};

const CURRENT = { match: "in" as const, periods: [{ first: "2026-03-02", last: "2026-04-26" }] };
const PREVIOUS = { match: "in" as const, periods: [{ first: "2026-01-05", last: "2026-03-01" }] };

/** A result of these rows, compared with the 8 weeks before when given `previous` rows. */
export function resultOf(columns: Column[], rows: Rows, previous?: Rows): DatasetResult {
  return {
    columns,
    current: { dates: CURRENT, rows, truncated: false },
    comparison:
      previous === undefined
        ? null
        : { compare: "previous_period", dates: PREVIOUS, rows: previous, truncated: false },
    note: null,
  };
}

/** One row per week, starting on a Monday. */
function weekly(first: string, values: readonly number[]): Rows {
  const start = new Date(`${first}T00:00:00Z`).getTime();
  return values.map((value, index) => ({
    [WEEK.name]: `${new Date(start + index * 7 * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000`,
    [REVENUE.name]: value,
  }));
}

/** One number, with the period before it. */
export const TOTALS = resultOf(
  [REVENUE],
  [{ [REVENUE.name]: 328_400 }],
  [{ [REVENUE.name]: 301_150 }],
);

export const ORDER_TOTALS = resultOf(
  [ORDERS],
  [{ [ORDERS.name]: 4_212 }],
  [{ [ORDERS.name]: 4_530 }],
);

/** Eight weeks of revenue, with the eight weeks before. */
export const REVENUE_WEEKLY = resultOf(
  [WEEK, REVENUE],
  weekly("2026-03-02", [36_200, 38_900, 41_200, 39_800, 43_100, 40_700, 44_300, 44_200]),
  weekly("2026-01-05", [35_100, 34_800, 37_900, 36_400, 38_800, 39_600, 38_300, 40_250]),
);

const DAY: Column = {
  name: "orders.ordered_at.day",
  title: "Orders Ordered at",
  shortTitle: "Ordered at",
  type: "time",
};
const AOV: Column = {
  name: "orders.average_order_value",
  title: "Orders Average Order Value",
  shortTitle: "Average Order Value",
  type: "number",
  format: "currency",
};

/** Eight weeks of days: weekends are busier, and busier days have smaller orders. */
const ORDERS_DAILY = resultOf(
  [DAY, ORDERS, AOV],
  Array.from({ length: 56 }, (_, i) => {
    const orders = 52 + (i % 7 >= 5 ? 34 : 0) + ((i * 37) % 23);
    return {
      [DAY.name]: `${new Date(Date.UTC(2026, 2, 2 + i)).toISOString().slice(0, 10)}T00:00:00.000`,
      [ORDERS.name]: orders,
      [AOV.name]: 96 - orders * 0.22 + ((i * 13) % 11),
    };
  }),
);

/** Revenue and returns for each sales channel. */
export const BY_CHANNEL = resultOf(
  [CHANNEL, REVENUE, RETURNS],
  [
    { [CHANNEL.name]: "Online store", [REVENUE.name]: 189_300, [RETURNS.name]: 9_436 },
    { [CHANNEL.name]: "Point of sale", [REVENUE.name]: 97_850, [RETURNS.name]: 2_120 },
    { [CHANNEL.name]: "Wholesale", [REVENUE.name]: 41_250, [RETURNS.name]: 0 },
  ],
);

export const RETURN_RATE: Column = {
  name: "sales.return_rate",
  title: "Return Rate",
  shortTitle: "Return Rate",
  type: "number",
  format: "percent",
};

/** The weeks of REVENUE_WEEKLY, each with a return rate from 5% to 11%. */
export const WEEKLY_WITH_RATE = resultOf(
  [...REVENUE_WEEKLY.columns, RETURN_RATE],
  REVENUE_WEEKLY.current.rows.map((row, index) => ({
    ...row,
    [RETURN_RATE.name]: 0.05 + ((index * 3) % 7) / 100,
  })),
);

export const CUMULATIVE: Column = {
  name: "sales.cumulative_share",
  title: "Cumulative Share",
  shortTitle: "Cumulative %",
  type: "number",
  format: "percent",
};

/** Revenue by channel, largest first, with the share of the total so far. */
export const PARETO = resultOf(
  [{ name: "orders.channel", title: "Channel", type: "string" }, REVENUE, CUMULATIVE],
  [
    { "orders.channel": "Direct", [REVENUE.name]: 420_000, [CUMULATIVE.name]: 0.42 },
    { "orders.channel": "Paid Search", [REVENUE.name]: 260_000, [CUMULATIVE.name]: 0.68 },
    { "orders.channel": "Social", [REVENUE.name]: 170_000, [CUMULATIVE.name]: 0.85 },
    { "orders.channel": "Email", [REVENUE.name]: 100_000, [CUMULATIVE.name]: 0.95 },
    { "orders.channel": "Referral", [REVENUE.name]: 50_000, [CUMULATIVE.name]: 1 },
  ],
);

/** Acme's events in the weeks REVENUE_WEEKLY shows: a range, two on one day, and a launch. */
export const SAMPLE_EVENTS: Event[] = [
  {
    id: "spring-launch",
    type: "launch",
    title: "Spring collection launch",
    dates: { start: "2026-03-05" },
    link: "https://example.com/spring",
    added: { by: "maya@acme.com", at: "2026-02-10" },
  },
  {
    id: "spring-sale",
    type: "promotion",
    title: "Spring sale, sitewide",
    dates: { start: "2026-03-20", end: "2026-03-23" },
    scope: { sales_channel: ["web"] },
    added: { by: "maya@acme.com", at: "2026-03-01" },
  },
  {
    id: "checkout-outage",
    type: "outage",
    title: "Checkout down for an afternoon",
    dates: { start: "2026-03-20" },
    added: { by: "maya@acme.com", at: "2026-03-21" },
  },
  {
    id: "gear-guide",
    type: "press",
    title: "Featured in a spring gear guide",
    dates: { start: "2026-04-08" },
    added: { by: "sam@acme.com", at: "2026-04-09" },
  },
];

export const NOTES = `# Notes

Net revenue counts each sale on the day of its order and each return on the day it was processed.

- Orders count on the day they were placed.
- Read more in the [metric definitions](https://example.com/metrics).
`;

/** Acme's weekly sales app: three kinds of tile, a chart, a table, and notes. */
export const WEEKLY_SALES: App = {
  id: "weekly-sales",
  title: "Weekly sales",
  description: "Net revenue and orders for Acme, a made-up client.",
  inputs: {
    range: {
      type: "date_range",
      label: "Dates",
      default: { operator: "in_last", count: 8, unit: "week", completed: true },
    },
    channel: { type: "select", label: "Channel", options: ["web", "pos"] },
  },
  datasets: {
    totals: { measures: [REVENUE.name], compare: true },
    orders: { measures: [ORDERS.name], compare: true },
    revenue_weekly: {
      measures: [REVENUE.name],
      timeDimension: { dimension: "sales.happened_at", granularity: "week" },
      compare: true,
    },
    by_channel: { measures: [REVENUE.name, RETURNS.name], dimensions: [CHANNEL.name] },
    orders_daily: {
      measures: [ORDERS.name, AOV.name],
      timeDimension: { dimension: "orders.ordered_at", granularity: "day" },
    },
  },
  layout: [
    {
      id: "rev",
      type: "kpi",
      at: { x: 0, y: 0, w: 6, h: 8 },
      dataset: "totals",
      field: REVENUE.name,
    },
    {
      id: "ord",
      type: "kpi",
      at: { x: 6, y: 0, w: 6, h: 8 },
      dataset: "orders",
      field: ORDERS.name,
    },
    {
      id: "rev_trend",
      type: "line",
      at: { x: 0, y: 8, w: 8, h: 22 },
      dataset: "revenue_weekly",
      x: "sales.happened_at",
      y: [REVENUE.name],
    },
    {
      id: "channels",
      type: "table",
      at: { x: 8, y: 8, w: 4, h: 12 },
      title: "Channels",
      dataset: "by_channel",
    },
    {
      id: "notes",
      type: "markdown",
      at: { x: 8, y: 20, w: 4, h: 10 },
      title: "Notes",
      text: NOTES,
    },
    {
      id: "order_size",
      type: "scatter",
      at: { x: 0, y: 30, w: 12, h: 22 },
      title: "Order size on busier days",
      dataset: "orders_daily",
      x: ORDERS.name,
      y: AOV.name,
    },
  ],
};

const RESULTS: Readonly<Record<string, DatasetResult>> = {
  totals: TOTALS,
  orders: ORDER_TOTALS,
  revenue_weekly: REVENUE_WEEKLY,
  by_channel: BY_CHANNEL,
  orders_daily: ORDERS_DAILY,
};

/**
 * An Api that answers for WEEKLY_SALES from the data above. Pass commands of your own to show
 * another state, such as a dataset that fails or never answers.
 */
export function sampleApi(commands: Partial<Api> = {}): Api {
  return fakeApi({
    calendar: async () => Promise.resolve(CALENDAR),
    runDataset: async (_app, dataset) => {
      const result = RESULTS[dataset];
      return result === undefined
        ? Promise.reject(new Error(`The sample data has no dataset ${dataset}.`))
        : Promise.resolve(result);
    },
    listEvents: async () => Promise.resolve(SAMPLE_EVENTS),
    listMetrics: async () => Promise.resolve(ACME_METRICS),
    ...sampleHome(),
    listTerms: async () => Promise.resolve(ACME_TERMS),
    listSkills: async () => Promise.resolve([...ACME_SKILLS]),
    ...sampleLoads(),
    startLoad: async () => Promise.resolve(),
    checkProject: async () => Promise.resolve(),
    publishProject: async () => Promise.resolve({}),
    runHistory: async () => Promise.resolve(ACME_RUNS),
    getRun: getSampleRun,
    cancelRun: cancelSampleRun,
    ...sampleHistory(),
    filters: async () => Promise.resolve({ inputs: {}, targets: [], cubes: ACME_CUBES.cubes }),
    listCubes: async () => Promise.resolve(ACME_CUBES),
    setCubeIcon: async (_cube, icon) => Promise.resolve(icon),
    runQuery: sampleQuery,
    ...sampleModels(),
    getLineage: async () => Promise.resolve(SAMPLE_LINEAGE),
    getLineageBuilds: async () => Promise.resolve(SAMPLE_BUILDS),
    ...sampleRules(),
    listRefreshRules: async () => Promise.resolve({ rules: [] }),
    ...commands,
  });
}

// The Apps page's list for Acme, as Maya, an editor, sees it on Friday morning, November 6, 2026.

/** The time the Apps page's stories count "Updated …" from. */
export const APPS_NOW = new Date("2026-11-06T14:30:00.000Z");

const EDITABLE = {
  edit: true,
  setVisibility: true,
  setOwner: false,
  lock: false,
  archive: true,
  restore: false,
};

/** The apps Maya can see, in no order: the page sorts them. */
export const SAMPLE_APPS: AppSummary[] = [
  appSummary("daily-pulse", "Daily pulse", {
    icon: "activity",
    color: "sky",
    description: "Revenue, orders, and returns for the last 8 weeks.",
    updatedAt: "2026-11-04T15:10:00.000Z",
    updatedBy: "priya@acme.com",
    can: EDITABLE,
  }),
  appSummary("returns", "Returns", {
    icon: "repeat",
    color: "honey",
    description: "Return rate by product and reason, with refunds.",
    owner: "maya@acme.com",
    updatedAt: "2026-10-30T18:00:00.000Z",
    updatedBy: "maya@acme.com",
    can: EDITABLE,
  }),
  appSummary("contribution-margin", "Contribution margin", {
    icon: "percent",
    color: "sage",
    description: "Margin after shipping, fees, and ad spend, by channel.",
    visibility: "restricted",
    groups: ["finance"],
    updatedAt: "2026-10-28T16:00:00.000Z",
    updatedBy: "priya@acme.com",
    can: EDITABLE,
  }),
  appSummary("new-customers", "New customers", {
    icon: "users",
    color: "lavender",
    description: "First orders by channel and the discount codes they used.",
    updatedAt: "2026-11-03T13:00:00.000Z",
    updatedBy: "jordan@acme.com",
  }),
  appSummary("wholesale", "Wholesale accounts, with margin and payment terms for each buyer", {
    description:
      "Orders, margin, and days to pay for each wholesale account, with the terms we agreed and the buyer who signed them.",
    visibility: "restricted",
    groups: ["finance", "leadership", "wholesale-team"],
    owner: "maya@acme.com",
    locked: true,
    updatedAt: "2026-10-15T14:00:00.000Z",
    updatedBy: "maya@acme.com",
    can: EDITABLE,
  }),
  appSummary("ad-spend", "Ad spend", {
    icon: "megaphone",
    color: "plum",
    description: "Spend, clicks, and return on ad spend by platform.",
    updatedAt: "2026-11-05T21:00:00.000Z",
    updatedBy: "jordan@acme.com",
  }),
  appSummary("inventory-cover", "Inventory cover", {
    icon: "boxes",
    color: "teal",
    description: "Weeks of stock left for each product at the current sales pace.",
    updatedAt: "2026-11-06T14:10:00.000Z",
  }),
  appSummary("q4-planner", "Q4 planner", {
    description: "Try budgets and discount levels against last year's holiday sales.",
    visibility: "restricted",
    owner: "maya@acme.com",
    updatedAt: "2026-09-30T14:00:00.000Z",
    updatedBy: "maya@acme.com",
    can: EDITABLE,
  }),
];

/** Maya's pins and the apps she opened lately. */
export const SAMPLE_PINS: PinnedApp[] = [
  { id: "daily-pulse", pinnedAt: "2026-09-01T13:00:00.000Z" },
  { id: "q4-planner", pinnedAt: "2026-10-01T13:00:00.000Z" },
];
export const SAMPLE_RECENT: RecentApp[] = [
  { id: "daily-pulse", openedAt: "2026-11-06T11:02:00.000Z" },
  { id: "contribution-margin", openedAt: "2026-11-05T20:00:00.000Z" },
  { id: "returns", openedAt: "2026-11-05T15:00:00.000Z" },
  { id: "ad-spend", openedAt: "2026-11-03T16:00:00.000Z" },
];

/** An app Priya archived after last year's holidays. */
export const SAMPLE_ARCHIVED: AppSummary[] = [
  appSummary("bfcm-2025", "BFCM 2025", {
    description: "Black Friday to Cyber Monday, hour by hour.",
    archived: { by: "priya@acme.com", at: "2026-01-06T15:00:00.000Z" },
    updatedAt: "2026-01-06T15:00:00.000Z",
    can: { ...EDITABLE, edit: false, setVisibility: false, archive: false, restore: true },
  }),
  appSummary("summer-sale", "Summer sale 2026", {
    archived: { by: "maya@acme.com", at: "2026-09-02T15:00:00.000Z" },
    updatedAt: "2026-09-02T15:00:00.000Z",
    can: { ...EDITABLE, edit: false, setVisibility: false, archive: false, restore: true },
  }),
];

/**
 * Sam at Acme, a viewer who signed in with Google, unless `more` says otherwise. A null `name` is
 * an account without one, as with an emailed link or the local picker.
 */
export function sampleSession(
  more: Partial<Session> = {},
  name: string | null = "Sam Lee",
): Session {
  return {
    current: "sam@acme.com",
    signedIn: true,
    picked: false,
    admin: false,
    ...(name === null ? {} : { name }),
    role: "viewer",
    fluency: "plain",
    groups: ["everyone", "marketing"],
    admins: ["maya@acme.com"],
    people: [],
    methods: ["google", "email"],
    ...more,
  };
}

/** A made-up picture, as Google would send one. */
export const PICTURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAABdElEQVR42s3OR3LCUBCE4T6dD+Hj+BA42zjbIgiBBIigHHwMH8WLx+IVQtKbKRBT9a27f/SCX1HQ25ai4HpbioKbTSkKbjelKLhbF6Lgfl2IIi/oYVWIgsdVIQqe/FwUPPs525/bq8PeRN/PeRpqFN4s+sucobVm10RfxssypzKsUajjeF1kJKQahbSPt0VGwggi7eN9npEwgkj7+JhnJIwg0r68oE8vJWEEkfbx5aUkjCDSPr7dlIQRRNrHj5uSMIJI+7DclIpUQx2HNUsYTGvoyxjMEp7WGt4shtOEraGGvYnRNBEFYycWBbYTiyIvaDKJRYEziRkuLq9MMJYxtSNzhh1V5heY2ZEJdorO5AiuHbU6So3S+gV3HDU7Ys2uqfEO3jhqcPQapeER81FY50Q1St0pFqPwoJPWKAd/sRyGVR3UKNVr+MOwqrOg6jXOWHOwCatBsKfjoL13rAeBruMaRQ/Axgp0ZwnSA7C1At1ZgvSAf2pcWL5puKRmAAAAAElFTkSuQmCC";

/** Maya at Acme, an editor and admin. */
export const MAYA: Session = sampleSession({
  current: "maya@acme.com",
  admin: true,
  name: "Maya Chen",
  role: "editor",
  groups: ["everyone", "finance", "pii"],
});
