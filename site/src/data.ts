// Sample content for the askdipper.com page. Every number belongs to Acme, the made-up brand
// in dipper/fixtures/client. Nothing here is a customer, a benchmark, or a price.

export interface Point {
  readonly label: string;
  readonly value: number;
  readonly prior?: number;
}

/** Acme's net revenue by week, eight weeks to the week of Mar 2, with the same weeks last year. */
export const WEEKS: readonly Point[] = [
  { label: "Jan 12", value: 38_420, prior: 31_050 },
  { label: "Jan 19", value: 40_180, prior: 32_400 },
  { label: "Jan 26", value: 39_260, prior: 33_120 },
  { label: "Feb 2", value: 42_870, prior: 34_010 },
  { label: "Feb 9", value: 46_950, prior: 37_880 },
  { label: "Feb 16", value: 43_310, prior: 35_240 },
  { label: "Feb 23", value: 45_395, prior: 36_700 },
  { label: "Mar 2", value: 48_210, prior: 38_910 },
];

/** Share of orders from returning customers, by month. */
export const RETURNING: readonly Point[] = [
  { label: "Sep", value: 30.4 },
  { label: "Oct", value: 30.9 },
  { label: "Nov", value: 31.2 },
  { label: "Dec", value: 29.8 },
  { label: "Jan", value: 32.6 },
  { label: "Feb", value: 34.1 },
];

/** Products by share of units returned, last 30 days. */
export const RETURNS: readonly { readonly name: string; readonly rate: number }[] = [
  { name: "Ridge Rain Shell", rate: 18.4 },
  { name: "Trailhead Fleece", rate: 14.2 },
  { name: "Merino Crew Sock, 3-pack", rate: 11 },
  { name: "Camp Mug Set", rate: 6.3 },
  { name: "Wool Throw Blanket", rate: 4.1 },
];
export const STORE_RETURN_RATE = 9.6;

export type QuestionId = "week" | "returns" | "repeat";

export const QUESTIONS: readonly { readonly id: QuestionId; readonly ask: string }[] = [
  { id: "week", ask: "How did last week go?" },
  { id: "returns", ask: "Which product has the highest return rate?" },
  { id: "repeat", ask: "Are more orders coming from repeat customers?" },
];

export type JobId = "data" | "review" | "numbers" | "why" | "build";

export type Wear = "hard-hat" | "glasses" | "pencil" | "cap" | "beret";

export interface Job {
  readonly id: JobId;
  readonly role: string;
  readonly job: string;
  /** When on a Monday the page shows this job being done. */
  readonly time: string;
  /** The fill class of this job's bird. */
  readonly tone: string;
  readonly wear: Wear;
}

/** The jobs a data team does, in the order of the day the page walks through. */
export const JOBS: readonly Job[] = [
  {
    id: "data",
    role: "Data engineer",
    job: "Collects your data",
    time: "6:00 AM",
    tone: "fill-team-ocean",
    wear: "hard-hat",
  },
  {
    id: "review",
    role: "Analyst",
    job: "Answers your questions",
    time: "7:00 AM",
    tone: "fill-team-tangerine",
    wear: "glasses",
  },
  {
    id: "numbers",
    role: "Analytics engineer",
    job: "Defines your numbers",
    time: "9:40 AM",
    tone: "fill-team-forest",
    wear: "pencil",
  },
  {
    id: "why",
    role: "Data scientist",
    job: "Explains what changed",
    time: "11:15 AM",
    tone: "fill-team-grape",
    wear: "cap",
  },
  {
    id: "build",
    role: "BI developer",
    job: "Builds what you ask for",
    time: "3:30 PM",
    tone: "fill-team-graphite",
    wear: "beret",
  },
];

export function jobOf(id: JobId): Job {
  const job = JOBS.find((each) => each.id === id);
  if (job === undefined) {
    throw new Error(`No job ${id}.`);
  }
  return job;
}

export interface Driver {
  readonly name: string;
  readonly value: string;
  /** Percent change on the week before. */
  readonly change: number;
}

/**
 * Last week's online net revenue split into what made it: orders times average order value, and
 * orders as visits times conversion rate. Visits only count the online store, so the tree leaves
 * in-store sales out. This week 531 × $78.70 ≈ $41,790 and 18,630 × 2.85% ≈ 531; the week before
 * 510 × $78.50 = $40,035 and 18,890 × 2.70% ≈ 510. Online's $1,755 rise plus in-store's $1,060 is
 * the whole week's $2,815 ($48,210 against $45,395).
 */
export const DRIVERS = {
  revenue: { name: "Online net revenue", value: "$41,790", change: 4.4 },
  orders: { name: "Orders", value: "531", change: 4.1 },
  aov: { name: "Average order value", value: "$78.70", change: 0.3 },
  visits: { name: "Visits", value: "18,630", change: -1.4 },
  conversion: { name: "Conversion rate", value: "2.85%", change: 5.6 },
} as const satisfies Record<string, Driver>;

/** Last week's net revenue by channel against the week before. The rows add up to the whole change. */
export const MOVERS: readonly { readonly name: string; readonly by: number }[] = [
  { name: "Online store", by: 1755 },
  { name: "In store", by: 1060 },
];

/** Net revenue by month from the store, then the months a spreadsheet forecasts. */
export const FORECAST = {
  actuals: [
    { month: "Jan", value: 171_380 },
    { month: "Feb", value: 178_530 },
  ],
  months: ["Mar", "Apr", "May", "Jun"],
  growth: 5,
} as const;

/** Units in stock and sold per week, for the reorder planner. */
export const STOCK: readonly {
  readonly name: string;
  readonly onHand: number;
  readonly perWeek: number;
}[] = [
  { name: "Ridge Rain Shell", onHand: 140, perWeek: 46 },
  { name: "Camp Mug Set", onHand: 130, perWeek: 22 },
  { name: "Trailhead Fleece", onHand: 420, perWeek: 38 },
  { name: "Wool Throw Blanket", onHand: 260, perWeek: 12 },
];

/** Sources Dipper Connectors loads today (connectors/contract.json), grouped the way a brand thinks of them. */
export const SOURCE_GROUPS: readonly {
  readonly kind: string;
  readonly names: string;
  readonly updated: string;
}[] = [
  { kind: "Store", names: "Shopify", updated: "6:02 AM" },
  { kind: "Ads", names: "Meta, Google, TikTok", updated: "6:05 AM" },
  { kind: "Email and texts", names: "Klaviyo, Postscript", updated: "6:04 AM" },
  { kind: "Website", names: "Google Analytics, Search Console", updated: "6:08 AM" },
  { kind: "Reviews and support", names: "Okendo, Gorgias", updated: "6:03 AM" },
  { kind: "Returns", names: "Loop Returns", updated: "6:03 AM" },
  { kind: "Surveys and attribution", names: "Fairing, Northbeam", updated: "6:07 AM" },
];

export const REFUNDS_BY_CHANNEL: readonly { readonly name: string; readonly value: number }[] = [
  { name: "Online", value: 3420 },
  { name: "In store", value: 286 },
];

const wholeMoney = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

export const formatWholeMoney = (value: number): string => wholeMoney.format(value);
export const formatThousands = (value: number): string => `$${String(Math.round(value / 1000))}k`;
