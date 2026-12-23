/**
 * Made-up numbers for a small online brand, the same ones the image mock-ups show.
 * Weeks start on Monday (the client's week_start). "Today" is Friday, Nov 6, 2026,
 * so the last 8 completed weeks run Sep 7 – Nov 1, and the previous period Jul 13 – Sep 6.
 */

export type Direction = "higher_is_better" | "lower_is_better" | "neutral";

export type Metric = {
  id: string;
  label: string;
  /** One-line definition, shown in definition cards and the search list. */
  definition: string;
  format: "currency" | "currency_cents" | "number" | "percent";
  direction: Direction;
};

export const metrics = {
  net_revenue: {
    id: "net_revenue",
    label: "Net revenue",
    definition: "Order revenue after discounts and refunds, before shipping and tax.",
    format: "currency",
    direction: "higher_is_better",
  },
  orders: {
    id: "orders",
    label: "Orders",
    definition: "Orders placed, not counting test or cancelled orders.",
    format: "number",
    direction: "higher_is_better",
  },
  aov: {
    id: "aov",
    label: "Avg order value",
    definition: "Net revenue divided by orders.",
    format: "currency_cents",
    direction: "higher_is_better",
  },
  return_rate: {
    id: "return_rate",
    label: "Return rate",
    definition: "Returned orders divided by orders.",
    format: "percent",
    direction: "lower_is_better",
  },
} satisfies Record<string, Metric>;

export const period = {
  label: "Last 8 completed weeks",
  range: "Sep 7 – Nov 1",
  previousRange: "Jul 13 – Sep 6",
  asOf: "6:00 AM",
};

export type Kpi = {
  metric: Metric;
  value: number;
  previous: number;
  /** Weekly values for a sparkline, oldest first. */
  trend: number[];
  previousTrend: number[];
};

export const kpis: Kpi[] = [
  {
    metric: metrics.net_revenue,
    value: 328_400,
    previous: 293_200,
    trend: [34_100, 38_900, 37_600, 43_500, 45_200, 51_100, 36_800, 41_200],
    previousTrend: [33_200, 35_100, 34_600, 36_900, 37_400, 38_800, 38_000, 39_200],
  },
  {
    metric: metrics.orders,
    value: 9_436,
    previous: 9_728,
    trend: [1_010, 1_120, 1_090, 1_240, 1_290, 1_440, 1_080, 1_166],
    previousTrend: [1_150, 1_210, 1_190, 1_230, 1_240, 1_250, 1_220, 1_238],
  },
  {
    metric: metrics.aov,
    value: 34.8,
    previous: 33.46,
    trend: [33.8, 34.7, 34.5, 35.1, 35.0, 35.5, 34.1, 35.3],
    previousTrend: [33.1, 33.4, 33.2, 33.6, 33.5, 33.7, 33.4, 33.8],
  },
  {
    metric: metrics.return_rate,
    value: 0.041,
    previous: 0.047,
    trend: [0.046, 0.044, 0.043, 0.042, 0.04, 0.039, 0.041, 0.04],
    previousTrend: [0.048, 0.047, 0.046, 0.048, 0.047, 0.046, 0.047, 0.047],
  },
];

export type WeekPoint = { date: Date; label: string; netRevenue: number; previous: number };

const weekStarts = ["2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"];
const weekLabels = ["Sep 7", "Sep 14", "Sep 21", "Sep 28", "Oct 5", "Oct 12", "Oct 19", "Oct 26"];

export const netRevenueByWeek: WeekPoint[] = weekStarts.map((iso, i) => ({
  date: new Date(`${iso}T12:00:00`),
  label: weekLabels[i] ?? iso,
  netRevenue: kpis[0]?.trend[i] ?? 0,
  previous: kpis[0]?.previousTrend[i] ?? 0,
}));

export type ChannelRow = { channel: string; netRevenue: number; share: number; slot: number | "other" };

/** Channels in palette-slot order (colors.yaml maps values to slots, not hex codes). */
export const netRevenueByChannel: ChannelRow[] = [
  { channel: "Online store", netRevenue: 164_200, share: 0.5, slot: 1 },
  { channel: "Amazon", netRevenue: 82_700, share: 0.25, slot: 2 },
  { channel: "Wholesale", netRevenue: 41_600, share: 0.13, slot: 3 },
  { channel: "TikTok Shop", netRevenue: 26_800, share: 0.08, slot: 4 },
  { channel: "Other", netRevenue: 13_100, share: 0.04, slot: "other" },
];

export type ProductRow = {
  product: string;
  category: string;
  netRevenue: number;
  orders: number;
  aov: number;
  returnRate: number;
};

export const topProducts: ProductRow[] = [
  { product: "Insulated Water Bottle (32 oz)", category: "Drinkware", netRevenue: 42_600, orders: 1_208, aov: 35.26, returnRate: 0.021 },
  { product: "Everyday Backpack", category: "Bags", netRevenue: 36_100, orders: 847, aov: 42.62, returnRate: 0.058 },
  { product: "Classic Cap", category: "Apparel", netRevenue: 28_400, orders: 1_053, aov: 26.97, returnRate: 0.034 },
  { product: "Cozy Hoodie", category: "Apparel", netRevenue: 25_900, orders: 612, aov: 42.32, returnRate: 0.072 },
  { product: "Canvas Tote", category: "Bags", netRevenue: 18_700, orders: 765, aov: 24.44, returnRate: 0.018 },
  { product: "Ceramic Mug", category: "Drinkware", netRevenue: 16_200, orders: 921, aov: 17.59, returnRate: 0.026 },
  { product: "Trail Socks (3-pack)", category: "Apparel", netRevenue: 14_800, orders: 1_102, aov: 13.43, returnRate: 0.011 },
  { product: "Packable Rain Shell", category: "Apparel", netRevenue: 13_900, orders: 214, aov: 64.95, returnRate: 0.094 },
  { product: "Enamel Camp Cup", category: "Drinkware", netRevenue: 9_300, orders: 588, aov: 15.82, returnRate: 0.015 },
  { product: "Sticker Pack", category: "Accessories", netRevenue: 4_100, orders: 1_366, aov: 3.0, returnRate: 0.002 },
];

export const hub = {
  name: "Sales",
  apps: [
    { id: "daily-pulse", title: "Daily pulse" },
    { id: "returns", title: "Returns" },
    { id: "contribution-margin", title: "Contribution margin" },
  ],
};

/** A hub with many apps, to show how the tabs wrap. */
export const bigHubApps = [
  ...hub.apps,
  { id: "new-customers", title: "New customers" },
  { id: "repeat-rate", title: "Repeat rate" },
  { id: "wholesale", title: "Wholesale" },
  { id: "promotions", title: "Promotions" },
  { id: "inventory-cover", title: "Inventory cover" },
  { id: "regional-sales", title: "Regional sales" },
  { id: "forecast-vs-actual", title: "Forecast vs actual" },
];

export const otherHubs = ["Sales", "Marketing", "Operations"];

export const person = { name: "Sam Rivera", email: "sam@acme.com", initials: "SR" };

export const starterQuestions = [
  "Why did orders drop 3%?",
  "Which channel grew fastest?",
  "How do returns compare to last month?",
  "What's driving average order value?",
];
