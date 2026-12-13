import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { records } from "../library/db.ts";
import { CollectionTemplate, Started } from "./collection-schema.ts";

export const collectionTemplates = records("collection-templates", CollectionTemplate);
export const checklists = records("checklists", Started);

const presets: CollectionTemplate[] = [
  {
    id: "collection:stock",
    author: "Dipper",
    title: "Stay ahead of stockouts",
    description: "Find products running low, get a warning and decide what to reorder each Monday.",
    steps: [
      {
        item: "template:cover",
        result: "Stock cover shows days left for every active product.",
        optional: false,
      },
      {
        item: "example:low",
        result: "A test warning names the products below your threshold.",
        optional: false,
        dependency: "Inventory",
      },
      {
        item: "example:buy",
        result: "The buying team has reviewed a sample reorder list and its schedule.",
        optional: true,
      },
    ],
  },
  {
    id: "collection:trade",
    author: "Dipper",
    title: "Run the Monday trading meeting",
    description: "Bring weekly sales and a channel breakdown to the meeting.",
    steps: [
      {
        item: "template:trading",
        result: "The dashboard matches last week’s sales by channel.",
        optional: false,
      },
      {
        item: "example:brief",
        result: "The team has checked the numbers in the briefing before the meeting.",
        optional: false,
      },
    ],
  },
];
export function myCollections(ctx: Context): Started[] {
  // Neither the latest Explore status nor the copy picker should depend on UUID order.
  return checklists
    .list(ctx)
    .filter((row) => row.owner === personOf(ctx))
    .toSorted((a, b) => a.at.localeCompare(b.at));
}
export function templatesFor(ctx: Context): CollectionTemplate[] {
  return [
    ...presets,
    ...collectionTemplates.list(ctx).filter((row) => row.author === personOf(ctx)),
  ];
}
