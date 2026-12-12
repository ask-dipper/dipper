// Prototype data. A warehouse tab has one query and a named range per row.
import { inputDates, startOf, todayIn, type DateRangeValue } from "@dipper/core/browser";
import { initial, model } from "./plan.ts";

type Flow = "Revenue" | "COGS" | "Marketing";
export type Metric = Flow | "Inventory";
export type Grain = "total" | "day" | "week" | "month" | "quarter" | "year";
export type Split = "Category" | "Channel" | "Region" | "Total";
export interface Query {
  metric: Metric;
  split: Split;
  range: DateRangeValue | null;
  grain: Grain;
}

export const metrics: Record<Metric, string> = {
  Inventory: "Inventory value",
  Revenue: "Net revenue",
  COGS: "Cost of goods",
  Marketing: "Marketing spend",
};
const splits: Record<Split, string[]> = {
  Category: ["Bedding", "Bath"],
  Channel: ["Online", "Retail"],
  Region: ["West", "East"],
  Total: [],
};
const indices: Record<Flow, number> = { Revenue: 0, COGS: 3, Marketing: 5 };
const history: Record<Flow, number[]> = {
  Revenue: [645000, 670000, 690000],
  COGS: [270900, 274700, 276000],
  Marketing: [133000, 135000, 143000],
};
const periods = ["Jul 2026", "Aug 2026", "Sep 2026", "Oct 2026", "Nov 2026", "Dec 2026"];

interface Series {
  label: string;
  key: string;
  values: number[];
}
export interface Dataset {
  name: string;
  heading: string;
  months: string[];
  rows: Series[];
}

function periodRange(six: boolean): DateRangeValue {
  return { operator: "between", start: six ? "2026-07-01" : "2026-10-01", end: "2026-12-31" };
}
export const firstQuery: Query = {
  metric: "Revenue",
  split: "Total",
  range: periodRange(false),
  grain: "month",
};
export function tabName({ metric, split }: Query): string {
  return split === "Total" ? metrics[metric] : `${metrics[metric]} by ${split.toLowerCase()}`;
}

function values(metric: Flow, latest: boolean, count: number): number[] {
  const fall = model(initial, latest)
    .slice(0, 3)
    .map((column) => column[indices[metric]]?.value ?? 0);
  return [...history[metric], ...fall].slice(-count);
}

export function baseData(latest: boolean): Dataset {
  return {
    name: "Actuals",
    heading: "Acme · Monthly",
    months: periods.slice(-3),
    rows: [
      { label: metrics.Revenue, key: "actual_revenue", values: values("Revenue", latest, 3) },
      { label: metrics.COGS, key: "actual_cogs", values: values("COGS", latest, 3) },
      { label: metrics.Marketing, key: "actual_spend", values: values("Marketing", latest, 3) },
    ],
  };
}

export const timezone = "America/New_York";
export const dateFields: Record<Metric, string | null> = {
  Revenue: "Order date",
  COGS: "Order date",
  Marketing: "Spend date",
  Inventory: null,
};
export function breakdowns(metric: Metric): Split[] {
  if (metric === "Inventory") {
    return ["Total", "Region", "Category"];
  }
  if (metric === "Marketing") {
    return ["Total", "Channel", "Region"];
  }
  return ["Total", "Channel", "Region", "Category"];
}

function includeDay(range: Query["range"]) {
  if (!range) {
    return () => true;
  }
  const filter = inputDates(range, todayIn(timezone, new Date()), "monday");
  if (!("spans" in filter)) {
    return () => filter.match === "not_null";
  }
  return (day: string) =>
    filter.spans.some(
      ({ start, end }) => (start === null || day >= start) && (end === null || day < end),
    ) ===
    (filter.match === "in");
}
function periodLabel(day: string, grain: Grain): string {
  const first = startOf(day, grain === "total" ? "month" : grain, "monday");
  switch (grain) {
    case "total":
      return "Total";
    case "month":
      return periods[Number(first.slice(5, 7)) - 7] ?? first;
    case "quarter":
      return `Q${String(Math.ceil(Number(first.slice(5, 7)) / 3))} 2026`;
    case "year":
      return first.slice(0, 4);
    case "week":
      return `Week of ${first}`;
    case "day":
      return first;
  }
}

// Spread each fixture month across days, preserving its totals even after regrouping.
function buckets(query: Query, latest: boolean) {
  const result = new Map<string, { total: number; part: number }>();
  if (query.metric === "Inventory") {
    result.set("Current", { total: 418000, part: query.split === "Region" ? 165000 : 247000 });
    return result;
  }
  const keep = includeDay(query.range);
  const share = { Channel: 0.68, Region: 0.42, Category: 0.51, Total: 0 }[query.split];
  for (const [i, amount] of values(query.metric, latest, 6).entries()) {
    const days = new Date(Date.UTC(2026, i + 7, 0)).getUTCDate();
    const portion = Math.round(amount * (share + i * 0.02));
    for (let d = 0; d < days; d++) {
      const day = new Date(Date.UTC(2026, i + 6, d + 1)).toISOString().slice(0, 10);
      if (!keep(day)) {
        continue;
      }
      const key = periodLabel(day, query.grain);
      const bucket = result.get(key) ?? { total: 0, part: 0 };
      const daily = (n: number) => Math.round((n * (d + 1)) / days) - Math.round((n * d) / days);
      bucket.total += daily(amount);
      bucket.part += daily(portion);
      result.set(key, bucket);
    }
  }
  return result;
}

export function endColumn(data: Dataset): string {
  const count = data.months.length;
  const prefix = count < 26 ? "" : String.fromCharCode(64 + Math.floor(count / 26));
  return prefix + String.fromCharCode(65 + (count % 26));
}

export function sample(query: Query, name: string, latest: boolean): Dataset {
  const { metric, split } = query;
  const prefix = `data_${name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")}`;
  const grouped = buckets(query, latest);
  const all = Array.from(grouped.values(), (bucket) => bucket.total);
  const first = Array.from(grouped.values(), (bucket) => bucket.part);
  const rows = splits[split].map((label, i) => ({
    label,
    key: `${prefix}_${label.toLowerCase()}`,
    values: i === 0 ? first : all.map((v, k) => v - (first[k] ?? 0)),
  }));
  rows.push({
    label: split === "Total" ? metrics[metric] : "Total",
    key: `${prefix}_total`,
    values: all,
  });
  return {
    name: name.trim(),
    heading: split === "Total" ? "Metric" : `${metrics[metric]} · ${split}`,
    months: Array.from(grouped.keys()),
    rows,
  };
}
export function extent(data: Dataset): string {
  return `B2:${endColumn(data)}${String(data.rows.length + 1)}`;
}

// Storybook only. Match a small vocabulary without sending a prompt to a model.
export function sampleRequest(prompt: string): Query | string {
  const matches: Metric[] = [];
  if (/\b(revenue|sales)\b/i.test(prompt)) {
    matches.push("Revenue");
  }
  if (/\b(cogs|cost of goods)\b/i.test(prompt)) {
    matches.push("COGS");
  }
  if (/\b(marketing|spend)\b/i.test(prompt)) {
    matches.push("Marketing");
  }
  const [metric] = matches;
  if (!metric || matches.length !== 1) {
    return "Choose one sample metric per request.";
  }
  const channel = /\bchannels?\b/i.test(prompt);
  const region = /\bregions?\b/i.test(prompt);
  if (channel && region) {
    return "Choose either channel or region.";
  }
  if (
    /\b(?:years?|weeks?|daily|weekly|quarterly|all time|by (?!channels?\b|regions?\b|month\b)|(?!(?:3|6)\b)\d+|twelve)\b/i.test(
      prompt,
    )
  ) {
    return "Try a monthly request for 3 or 6 months, optionally by channel or region.";
  }
  return {
    metric,
    split: channel ? "Channel" : region ? "Region" : "Total",
    grain: "month",
    range: periodRange(/\b(6|six)\b/i.test(prompt)),
  };
}
