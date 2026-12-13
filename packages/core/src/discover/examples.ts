import { listing, type Listing } from "./schema.ts";

export function exampleListings(): Listing[] {
  return [
    listing({
      id: "example:low",
      category: "Alerts",
      title: "Low stock warning",
      description: "Find products with less than a week of stock remaining.",
      requirements: ["Inventory", "Sales by product"],
      action: "Try once",
      prompt:
        "Check once for products with less than 7 days of cover using current stock and the last 14 days of sales. Show missing inputs. Do not schedule or activate an alert.",
    }),
    listing({
      id: "example:buy",
      category: "Routines",
      title: "Weekly reorder list",
      description: "Review the items most likely to sell out before the next delivery.",
      requirements: ["Inventory", "Sales by product"],
      action: "Try once",
      prompt:
        "Prepare one reorder list using current stock and recent daily sales. Ask about lead times. Only run this once. Do not create a routine.",
    }),
    listing({
      id: "example:brief",
      category: "Routines",
      title: "Monday briefing",
      description: "Summarise last week’s sales and the biggest changes.",
      requirements: ["Orders"],
      action: "Try once",
      prompt:
        "Prepare one briefing with last week's sales by channel compared to the week before. Do not create a schedule.",
    }),
  ];
}
