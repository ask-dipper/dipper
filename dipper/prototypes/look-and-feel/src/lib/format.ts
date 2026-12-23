import type { Metric } from "@/data/sample";

const currency0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const currency2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const percent1 = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** Full value, for tiles, tables, and tooltips. */
export function formatValue(value: number, format: Metric["format"]): string {
  switch (format) {
    case "currency":
      return currency0.format(value);
    case "currency_cents":
      return currency2.format(value);
    case "percent":
      return percent1.format(value);
    default:
      return number0.format(value);
  }
}

/** Short value for axes: one K or M scale per axis. */
export function formatCompact(value: number, format: Metric["format"]): string {
  const prefix = format === "currency" || format === "currency_cents" ? "$" : "";
  return `${prefix}${compact.format(value)}`;
}

export type Change = { text: string; up: boolean; tone: "good" | "bad" | "neutral" } | null;

/**
 * The change badge. Percent measures show points ("0.6 pts"); others show percent change.
 * No badge when the earlier value is missing or zero. Good or bad follows the measure's
 * direction, not whether the number went up.
 */
export function change(metric: Metric, value: number, previous: number): Change {
  if (!previous) return null;
  const up = value >= previous;
  const text =
    metric.format === "percent"
      ? `${Math.abs((value - previous) * 100).toFixed(1)} pts`
      : `${Math.round(Math.abs((value - previous) / previous) * 100)}%`;
  const better = metric.direction === "lower_is_better" ? !up : up;
  const tone = metric.direction === "neutral" ? "neutral" : better ? "good" : "bad";
  return { text, up, tone };
}
