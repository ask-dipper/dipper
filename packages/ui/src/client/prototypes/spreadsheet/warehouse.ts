// Prototype data. A warehouse tab has one query and a named range per row.
import { inputDates, startOf, todayIn, type DateRangeValue } from "@dipper/core/browser";
import { initial, model } from "./plan.ts";

type Flow = "Revenue" | "COGS" | "Marketing";
export type Metric = Flow | "Inventory";
export type Grain = "total" | "day" | "week" | "month" | "quarter" | "year";
export type Split = "Category" | "Channel" | "Region";
export interface Query {
  metric: Metric;
  dimensions: Split[];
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
};
const indices: Record<Flow, number> = { Revenue: 0, COGS: 3, Marketing: 5 };
const history: Record<Flow, number[]> = {
  Revenue: [645000, 670000, 690000],
  COGS: [270900, 274700, 276000],
  Marketing: [133000, 135000, 143000],
};
const periods = ["Jul 2026", "Aug 2026", "Sep 2026", "Oct 2026", "Nov 2026", "Dec 2026"];

interface Series {
  labels: string[];
  key: string;
  values: number[];
}
export interface Dataset {
  name: string;
  headings: string[];
  months: string[];
  rows: Series[];
}

function periodRange(six: boolean): DateRangeValue {
  return { operator: "between", start: six ? "2026-07-01" : "2026-10-01", end: "2026-12-31" };
}
export const firstQuery: Query = {
  metric: "Revenue",
  dimensions: [],
  range: periodRange(false),
  grain: "month",
};
export function tabName({ metric, dimensions }: Query): string {
  if (!dimensions.length) {
    return metrics[metric];
  }
  const name = `${metrics[metric]} by ${dimensions.join(" + ").toLowerCase()}`;
  return name.length <= 31 ? name : `${metrics[metric]} pivot`;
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
    headings: ["Acme · Monthly"],
    months: periods.slice(-3),
    rows: [
      { labels: [metrics.Revenue], key: "actual_revenue", values: values("Revenue", latest, 3) },
      { labels: [metrics.COGS], key: "actual_cogs", values: values("COGS", latest, 3) },
      { labels: [metrics.Marketing], key: "actual_spend", values: values("Marketing", latest, 3) },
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
    return ["Region", "Category"];
  }
  if (metric === "Marketing") {
    return ["Channel", "Region"];
  }
  return ["Channel", "Region", "Category"];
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

// Allocate each month's fixture once in a fixed order. Every pivot sums the same underlying rows.
interface Fact {
  fields: Partial<Record<Split, string>>;
  amount: number;
}
function facts(metric: Metric, amount: number, month: number): Fact[] {
  const share = { Channel: 0.68, Region: 0.42, Category: 0.51 };
  let rows: Fact[] = [{ fields: {}, amount }];
  for (const field of breakdowns(metric)) {
    rows = rows.flatMap((row) => {
      const first = Math.round(row.amount * (share[field] + month * 0.02));
      return splits[field].map((value, index) => ({
        fields: { ...row.fields, [field]: value },
        amount: index === 0 ? first : row.amount - first,
      }));
    });
  }
  return rows;
}
function buckets(query: Query, latest: boolean) {
  const result = new Map<string, Fact[]>();
  if (query.metric === "Inventory") {
    result.set("Current", [
      { fields: { Region: "West", Category: "Bedding" }, amount: 98000 },
      { fields: { Region: "West", Category: "Bath" }, amount: 67000 },
      { fields: { Region: "East", Category: "Bedding" }, amount: 149000 },
      { fields: { Region: "East", Category: "Bath" }, amount: 104000 },
    ]);
    return result;
  }
  const keep = includeDay(query.range);
  for (const [i, amount] of values(query.metric, latest, 6).entries()) {
    const days = new Date(Date.UTC(2026, i + 7, 0)).getUTCDate();
    const monthly = facts(query.metric, amount, i);
    for (let d = 0; d < days; d++) {
      const day = new Date(Date.UTC(2026, i + 6, d + 1)).toISOString().slice(0, 10);
      if (!keep(day)) {
        continue;
      }
      const key = periodLabel(day, query.grain);
      const bucket = result.get(key) ?? [];
      for (const fact of monthly) {
        const daily =
          Math.round((fact.amount * (d + 1)) / days) - Math.round((fact.amount * d) / days);
        bucket.push({ fields: fact.fields, amount: daily });
      }
      result.set(key, bucket);
    }
  }
  return result;
}
export function startColumn(data: Dataset): string {
  return String.fromCharCode(65 + data.headings.length);
}
export function endColumn(data: Dataset): string {
  const count = data.months.length + data.headings.length - 1;
  const prefix = count < 26 ? "" : String.fromCharCode(64 + Math.floor(count / 26));
  return prefix + String.fromCharCode(65 + (count % 26));
}

export function sample(query: Query, name: string, latest: boolean): Dataset {
  const { metric, dimensions } = query;
  const prefix = `data_${name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")}`;
  const grouped = buckets(query, latest);
  let paths: string[][] = [[]];
  for (const dimension of dimensions) {
    paths = paths.flatMap((path) => splits[dimension].map((value) => [...path, value]));
  }
  const rows: Series[] =
    dimensions.length === 0
      ? []
      : paths.map((path) => ({
          labels: path,
          key: `${prefix}_${path.toSorted().join("_").toLowerCase()}`,
          values: Array.from(grouped.values(), (entries) =>
            entries
              .filter((entry) => dimensions.every((field, i) => entry.fields[field] === path[i]))
              .reduce((sum, entry) => sum + entry.amount, 0),
          ),
        }));
  rows.push({
    labels:
      dimensions.length === 0
        ? [metrics[metric]]
        : dimensions.map((_, i) => (i === 0 ? "Total" : "")),
    key: `${prefix}_total`,
    values: Array.from(grouped.values(), (entries) =>
      entries.reduce((sum, entry) => sum + entry.amount, 0),
    ),
  });
  return {
    name: name.trim(),
    headings: dimensions.length === 0 ? ["Metric"] : dimensions,
    months: Array.from(grouped.keys()),
    rows,
  };
}
export function extent(data: Dataset): string {
  return `${startColumn(data)}2:${endColumn(data)}${String(data.rows.length + 1)}`;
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
  const dimensions: Split[] = [];
  for (const [word] of prompt
    .toLowerCase()
    .matchAll(/\b(?:channels?|regions?|categor(?:y|ies))\b/g)) {
    const field = word.startsWith("channel")
      ? "Channel"
      : word.startsWith("region")
        ? "Region"
        : "Category";
    if (!breakdowns(metric).includes(field)) {
      return "That dimension is unavailable for this metric.";
    }
    if (!dimensions.includes(field)) {
      dimensions.push(field);
    }
  }
  if (
    /\b(?:years?|weeks?|daily|weekly|quarterly|all time|by (?!channels?\b|regions?\b|(?:product )?categor(?:y|ies)\b|month\b)|(?!(?:3|6)\b)\d+|twelve)\b/i.test(
      prompt,
    )
  ) {
    return "Try a monthly request for 3 or 6 months, optionally by channel or region.";
  }
  return {
    metric,
    dimensions,
    grain: "month",
    range: periodRange(/\b(6|six)\b/i.test(prompt)),
  };
}
