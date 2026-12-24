import type { Metric } from "@dipper/core/browser";

/** A metric's area on the page: its cube, such as "sales" for sales.net_revenue. */
export function areaOf(metric: Pick<Metric, "name">): string {
  return metric.name.split(".")[0] ?? metric.name;
}

/** The areas of these metrics, in the order they first appear, which is the model's. */
export function areasOf(metrics: readonly Metric[]): string[] {
  return [...new Set(metrics.map(areaOf))];
}

/** An area as people read it: "order_items" is "Order items". */
export function areaTitle(area: string): string {
  const words = area.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
