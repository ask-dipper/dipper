// Prototype data. A warehouse tab has one monthly query and a named range per row.
import { initial, model } from "./plan.ts";

export type Metric = "Revenue" | "COGS" | "Marketing";
export type Split = "Channel" | "Region" | "Total";
export interface Query {
  metric: Metric;
  split: Split;
  months: 3 | 6;
}

export const metrics: Record<Metric, string> = {
  Revenue: "Net revenue",
  COGS: "Cost of goods",
  Marketing: "Marketing spend",
};
const splits: Record<Split, string[]> = {
  Channel: ["Online", "Retail"],
  Region: ["West", "East"],
  Total: [],
};
const indices: Record<Metric, number> = { Revenue: 0, COGS: 3, Marketing: 5 };
const history: Record<Metric, number[]> = {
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

export const firstQuery: Query = { metric: "Revenue", split: "Channel", months: 3 };
export function tabName({ metric, split }: Query): string {
  return split === "Total" ? metrics[metric] : `${metrics[metric]} by ${split.toLowerCase()}`;
}

function values(metric: Metric, latest: boolean, count: number): number[] {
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

export function sample(query: Query, name: string, latest: boolean): Dataset {
  const { metric, split, months } = query;
  const prefix = `data_${name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")}`;
  const all = values(metric, latest, months);
  const first = all.map((v, i) =>
    Math.round(v * ((split === "Channel" ? 0.68 : 0.42) + (i + 6 - months) * 0.02)),
  );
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
  return { name: name.trim(), heading: metrics[metric], months: periods.slice(-months), rows };
}
export function extent(data: Dataset): string {
  return `B2:${String.fromCharCode(65 + data.months.length)}${String(data.rows.length + 1)}`;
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
    months: /\b(6|six)\b/i.test(prompt) ? 6 : 3,
  };
}
