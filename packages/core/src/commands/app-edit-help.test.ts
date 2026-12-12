import { parseDocument, type Document } from "yaml";
import Value from "typebox/value";
import { describe, expect, it } from "bun:test";
import { AppOp, COMPONENT_TYPES } from "@dipper/contracts";
import { applyOp } from "../apps/ops/apply.ts";
import { appEdit } from "./app-drafts.ts";
import { appEditHelp } from "./app-edit-help.ts";
import {
  COMPONENT_EXAMPLES,
  DATASET_EXAMPLES,
  INPUT_EXAMPLES,
  OP_EXAMPLES,
} from "./app-edit-examples.ts";
import { describeCommand } from "./catalog.ts";

/** Base app YAML that gives every app.edit example its referenced datasets, inputs, components, and callouts. */
const BASE_APP = `id: weekly-sales
title: Weekly sales
inputs:
  dates:
    type: date_range
    label: Dates
    default: { operator: in_last, count: 30, unit: day, compare: previous_period }
  unused_input:
    type: number
    default: 5
datasets:
  order_lines:
    dimensions: [lines.buyer, lines.order_id, lines.color]
  kpis:
    measures:
      - orders.revenue
      - orders.gross_revenue
      - orders.discounts
      - orders.count
      - orders.avg_value
    timeDimension:
      dimension: orders.created_at
      dateRange: $dates
    compare: true
  daily:
    measures:
      - orders.revenue
      - orders.discounts
      - orders.count
    timeDimension:
      dimension: orders.created_at
      granularity: day
      dateRange: $dates
  by_channel:
    measures:
      - orders.revenue
      - orders.discounts
      - orders.count
    dimensions:
      - orders.channel
  unused:
    measures:
      - orders.count
layout:
  - id: rev
    type: kpi
    title: Revenue
    dataset: kpis
    field: orders.revenue
    at: { x: 0, y: 0, w: 4, h: 4 }
  - id: tree
    type: driver_tree
    title: Revenue tree
    at: { x: 0, y: 4, w: 12, h: 24 }
    root:
      id: net_rev
      dataset: kpis
      field: orders.revenue
      relation: sum
      children:
        - id: orders_node
          dataset: kpis
          field: orders.count
        - id: aov_node
          dataset: kpis
          field: orders.avg_value
callouts:
  - { id: existing_callout, text: "Check definition", by: Dipper }
`;

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function textOf(result: ReturnType<typeof appEditHelp>): string {
  expect(result).toHaveProperty("text");
  return "text" in result ? result.text : "";
}

function checkExample(example: (typeof OP_EXAMPLES)[string] | undefined): boolean {
  if (example === undefined) {
    return false;
  }
  const valid = Value.Check(appEdit.input, example);
  if (!valid) {
    return false;
  }
  let doc: Document = parseDocument(BASE_APP);
  for (const item of example.ops) {
    doc = applyOp(doc, item, "monday");
  }
  return true;
}

describe("app.edit focused help (#178)", () => {
  const fullSchema = describeCommand(appEdit).input;

  it("keeps the default app.edit overview under 150 lines", () => {
    const text = textOf(appEditHelp("app.edit  (write, editor)", fullSchema));
    expect(text.split("\n").length).toBeLessThanOrEqual(150);
    expect(text).toContain("driver_tree.node.add");
    expect(text).toContain("driver_tree");
    expect(text).toContain("derived");
    expect(text).toContain("date_range");
    expect(text).toContain("percent: true");
  });

  it.each(["stacked_bar", "stacked_area"] as const)(
    "documents percent: true on %s component help and app.edit schema",
    (component) => {
      const text = textOf(appEditHelp("app.edit  (write, editor)", fullSchema, { component }));
      expect(text).toContain("percent —");
      expect(text).toContain("100%");
      const described = JSON.stringify(fullSchema);
      expect(described).toContain('"percent"');
      expect(described).toContain("normalizes each bucket to 100%");
    },
  );

  it("provides a focused page with a valid example for every component type, op, dataset source, and input type", () => {
    for (const op of AppOp.anyOf.map((variant) => variant.properties.op.const)) {
      expect(textOf(appEditHelp("app.edit", fullSchema, { op }))).toContain(`app.edit op: ${op}`);
      expect(checkExample(OP_EXAMPLES[op])).toBe(true);
    }
    for (const type of COMPONENT_TYPES) {
      expect(textOf(appEditHelp("app.edit", fullSchema, { component: type }))).toContain(
        `app.edit component: ${type}`,
      );
      expect(checkExample(COMPONENT_EXAMPLES[type])).toBe(true);
    }
    for (const dataset of ["cube", "derived"]) {
      expect(textOf(appEditHelp("app.edit", fullSchema, { dataset }))).toContain(
        `app.edit dataset source: ${dataset}`,
      );
      expect(checkExample(DATASET_EXAMPLES[dataset])).toBe(true);
    }
    for (const input of ["date_range", "select", "number"]) {
      expect(textOf(appEditHelp("app.edit", fullSchema, { input }))).toContain(
        `app.edit input type: ${input}`,
      );
      expect(checkExample(INPUT_EXAMPLES[input])).toBe(true);
    }
  });

  it("explains which data a Sankey can draw", () => {
    const help = textOf(appEditHelp("app.edit", fullSchema, { component: "sankey" }));
    for (const words of ["transition rows", "bars", "cohort"]) {
      expect(help).toContain(words);
    }
  });

  it("prints the driver tree node shape once instead of six copies", () => {
    const needle = "Unique node identifier within this tree.";
    const compText = textOf(appEditHelp("app.edit", fullSchema, { component: "driver_tree" }));
    expect(countOccurrences(compText, needle)).toBe(1);
    expect(compText).toContain("up to 6 levels deep");

    const opText = textOf(appEditHelp("app.edit", fullSchema, { op: "driver_tree.node.add" }));
    expect(countOccurrences(opText, needle)).toBe(1);

    const schemaText = textOf(appEditHelp("app.edit", fullSchema, { schema: true }));
    expect(countOccurrences(schemaText, needle)).toBeLessThanOrEqual(2);
  });

  it("refuses unknown or multiple selectors", () => {
    expect(appEditHelp("app.edit", fullSchema, { component: "nope" })).toHaveProperty("error");
    expect(appEditHelp("app.edit", fullSchema, { op: "nope" })).toHaveProperty("error");
    expect(appEditHelp("app.edit", fullSchema, { dataset: "nope" })).toHaveProperty("error");
    expect(appEditHelp("app.edit", fullSchema, { input: "nope" })).toHaveProperty("error");
    expect(
      appEditHelp("app.edit", fullSchema, { component: "kpi", op: "component.add" }),
    ).toHaveProperty("error");
  });
});
