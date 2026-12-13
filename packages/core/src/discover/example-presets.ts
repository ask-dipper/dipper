import { createHash } from "node:crypto";
import type { KnownFields } from "./members.ts";
import type { DraftExample } from "./example-schema.ts";

interface Preset {
  cover?: boolean;
  id: string;
  description: string;
  requirements: string[];
  draft: DraftExample;
}
const audience = "Everyone in this workspace";
export const examplePresets: Preset[] = [
  {
    id: "example:low",
    cover: true,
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
    cover: true,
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

function standardFields(fields: KnownFields) {
  return (
    fields.get("inventory.days_of_cover")?.kind === "Metric" &&
    fields.get("inventory.product")?.kind === "Dimension"
  );
}
// Use the standard pair when present. A supply model can also expose per-product
// averages. Accept only a single matching pair in the same readable cube.
function supplyFields(fields: KnownFields) {
  if (standardFields(fields)) {
    return undefined;
  }
  const pairs = [];
  for (const { name, kind } of fields.values()) {
    const cube = /^([A-Za-z_][A-Za-z0-9_]*)\.avg_days_of_supply$/u.exec(name)?.[1];
    if (kind !== "Metric" || cube === undefined) {
      continue;
    }
    const split = `${cube}.product_title`;
    if (fields.get(split)?.kind === "Dimension") {
      pairs.push({ measure: name, split });
    }
  }
  return pairs.length === 1 ? pairs[0] : undefined;
}

export function examplesFor(fields: KnownFields): (Preset & { version: number })[] {
  const pair = supplyFields(fields);
  return examplePresets.map((item) => {
    if (item.cover !== true || !pair) {
      return { ...item, version: 1 };
    }
    // A different binding between preview and trial requires a fresh review.
    const version = 2 + createHash("sha256").update(JSON.stringify(pair)).digest().readUIntBE(0, 6);
    const { draft } = item;
    const preview: DraftExample =
      draft.category === "Alerts"
        ? { ...draft, condition: { ...draft.condition, ...pair } }
        : {
            ...draft,
            requires: [pair.measure, pair.split],
            prompt: `List the products most likely to sell out before the next delivery. Use ${pair.measure} by ${pair.split}. Explain that this is an average and state any lead time assumptions. Do not order anything.`,
          };
    const description =
      draft.category === "Alerts"
        ? "Find products averaging less than a week of supply."
        : item.description;
    return { ...item, description, draft: preview, version };
  });
}
