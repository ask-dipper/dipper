import type { App, Component } from "@dipper/contracts";
import { invalidInput } from "../errors.ts";
import type { Template } from "./template-schema.ts";

export function dashboard(metrics: string[]): Component[] {
  const width = 12 / metrics.length;
  return [
    ...metrics.map((title, index): Component => ({
      id: `metric${String(index + 1)}`,
      title,
      type: "kpi",
      at: { x: index * width, y: 0, w: width, h: 8 },
      placeholder: {},
    })),
    {
      id: "trend",
      title: `${metrics[0] ?? "Value"} over time`,
      type: "line",
      at: { x: 0, y: 8, w: 12, h: 16 },
      placeholder: {},
    },
    {
      id: "breakdown",
      title: "Breakdown",
      type: "table",
      at: { x: 0, y: 24, w: 12, h: 16 },
      placeholder: {},
    },
  ];
}

function preset(
  name: string,
  title: string,
  description: string,
  requirements: string[],
  metrics: string[],
): Template {
  return {
    id: `template:${name}`,
    title,
    description,
    requirements,
    author: "Dipper",
    version: 1,
    layout: dashboard(metrics),
    shared: true,
  };
}
export const dashboards = [
  preset(
    "trading",
    "Weekly trading",
    "Follow revenue, orders and order value across sales channels.",
    ["Orders"],
    ["Net revenue", "Orders", "Average order value"],
  ),
  preset(
    "cover",
    "Stock cover",
    "Compare available inventory with the pace of sales and spot items at risk.",
    ["Orders", "Inventory"],
    ["Days of stock", "Units available", "Daily sales"],
  ),
  preset(
    "repeat",
    "Repeat purchases",
    "See how often new customers come back for another order.",
    ["Orders", "Customers"],
    ["Repeat buyers", "New customers", "Repeat purchase rate"],
  ),
];

// Copy only positions and visual choices. Dataset filters, callouts, Markdown bodies, hidden
// component labels and member bindings can contain information specific to the original app.
function visibleLabel(card: Component): string | undefined {
  return (card.requires?.length ?? 0) > 0 ? undefined : card.title;
}
// A template never copies authored notes, prompts or fixed filter values.
function isTextCard(card: Component) {
  return card.type === "markdown" || card.type === "dynamic_summary";
}
function shape(card: Component, index: number): Component {
  const base = {
    id: `card${String(index + 1)}`,
    ...(card.at === undefined ? {} : { at: card.at }),
  };
  const label = visibleLabel(card);
  if (card.type === "section") {
    return { ...base, type: "section", title: label ?? "Section" };
  }
  if (isTextCard(card)) {
    return { ...base, type: "markdown", text: "Add text here." };
  }
  const type = card.type === "driver_tree" ? "table" : card.type;
  return {
    ...base,
    type,
    title: label ?? (type === "kpi" ? `Metric ${String(index + 1)}` : type.replaceAll("_", " ")),
    placeholder: {},
    ...("horizontal" in card && card.horizontal ? { horizontal: true } : {}),
  };
}
export function skeleton(app: App): App["layout"] {
  if (app.workbook) {
    throw invalidInput(
      "Choose a dashboard for a layout template. A spreadsheet has no dashboard layout.",
    );
  }
  return Array.isArray(app.layout) ? app.layout.map(shape) : { fill: shape(app.layout.fill, 0) };
}
