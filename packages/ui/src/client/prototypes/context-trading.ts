// Storybook only. A published app and its sources are distinct from the template in Discover.
import { ChartLine, Database, Gauge, LayoutDashboard, Repeat, type LucideIcon } from "lucide-react";
import { entry } from "./marketplace-catalog.ts";

export const sourceIcons: Record<string, LucideIcon> = {
  Chart: ChartLine,
  App: LayoutDashboard,
  Dataset: Database,
  Metric: Gauge,
  Routines: Repeat,
};
export const tradingApp = {
  id: "app:trading",
  kind: "App" as const,
  title: "Weekly trading",
  by: "Acme",
  description: "Sales, orders and channel performance for the Monday meeting.",
};
export const daily = {
  id: "component:trading:daily",
  kind: "Chart" as const,
  title: "Daily net revenue",
  by: "Acme",
  description:
    "Compares daily net revenue with the previous week. Friday was $5,700, down $600 from Thursday but $400 above the previous Friday.",
};
export const trend = {
  id: "dataset:trading:trend",
  kind: "Dataset" as const,
  title: "Revenue by day",
  by: "Acme",
  description:
    "One row per day in New York time. This view compares Oct 26–Nov 1 with Oct 19–25, 2026, across all channels.",
};
export const net = {
  id: "metric:sales.net_revenue",
  kind: "Metric" as const,
  title: "Net revenue",
  by: "Acme",
  description:
    "Product sales less discounts and returns, before shipping and tax. Returns reduce revenue on the day the refund is processed.",
};
export const tradingObjects = [tradingApp, daily, trend, net];
export const tradingSources = [
  ...tradingObjects,
  entry("brief"),
  entry("shopify-sales"),
  entry("shopify"),
];
export type TradingSource = (typeof tradingSources)[number];
export const dependencies: Record<string, string[]> = {
  [tradingApp.id]: [daily.id],
  [daily.id]: [trend.id],
  [trend.id]: [net.id],
  [net.id]: ["shopify-sales"],
  brief: [trend.id],
  "shopify-sales": ["shopify"],
};
export function sourceFor(id: string): TradingSource | undefined {
  return tradingSources.find((source) => source.id === id);
}
