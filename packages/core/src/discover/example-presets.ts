import type { DraftExample } from "./example-schema.ts";

interface Preset {
  id: string;
  description: string;
  requirements: string[];
  draft: DraftExample;
}
const audience = "Everyone in this workspace";
export const examplePresets: Preset[] = [
  {
    id: "example:low",
    description: "Find products with less than a week of stock remaining.",
    requirements: ["Inventory", "Sales by product"],
    draft: {
      title: "Low stock warning",
      category: "Alerts",
      schedule: "0 8 * * *",
      condition: {
        measure: "inventory.days_of_cover",
        comparison: "below",
        threshold: 7,
        split: "inventory.product",
      },
      sample: "Three products have less than seven days of stock. The blue mug has two days left.",
      intendedAudience: audience,
    },
  },
  {
    id: "example:orders",
    description: "Check whether the order count fell below target yesterday.",
    requirements: ["Daily orders"],
    draft: {
      title: "Daily order target",
      category: "Alerts",
      schedule: "0 9 * * *",
      condition: {
        measure: "orders.count",
        comparison: "below",
        threshold: 100,
        period: { dimension: "orders.ordered_at", days: 1 },
      },
      sample: "The store received 85 orders yesterday, below the target of 100.",
      intendedAudience: audience,
    },
  },
  {
    id: "example:buy",
    description: "Review the items most likely to sell out before the next delivery.",
    requirements: ["Inventory", "Sales by product"],
    draft: {
      title: "Weekly reorder list",
      category: "Routines",
      schedule: "0 8 * * 1",
      prompt:
        "List the products likely to sell out before the next delivery. Use stock and the last 14 days of sales. Show assumptions about lead times and do not order anything.",
      requires: ["inventory.days_of_cover", "inventory.product"],
      sample:
        "Reorder the small blue mug first. It has six days left and usually takes ten days to arrive.",
      intendedAudience: audience,
    },
  },
  {
    id: "example:brief",
    description: "Summarise last week’s sales and the biggest changes.",
    requirements: ["Sales by channel"],
    draft: {
      title: "Monday briefing",
      category: "Routines",
      schedule: "0 9 * * 1",
      prompt:
        "Compare last week’s completed sales by channel with the previous week. Show net revenue and the largest change.",
      requires: ["sales.net_revenue", "sales.happened_at", "sales.sales_channel"],
      sample:
        "Net revenue rose from $12,400 to $13,100. Web sales accounted for most of the increase.",
      intendedAudience: audience,
    },
  },
];
