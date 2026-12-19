import { readFile } from "node:fs/promises";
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
  range: {type: date_range, default: {operator: in_current, unit: month}}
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

const BASE_DOC = `id: march-review
title: March review
document:
  blocks:
    - id: intro
      type: text
      text: Revenue grew in March.
    - id: closing
      type: divider
layout: []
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
  const yaml = example.ops.some((item) => item.op.startsWith("document.block."))
    ? BASE_DOC
    : BASE_APP;
  let doc: Document = parseDocument(yaml);
  for (const item of example.ops) {
    doc = applyOp(doc, item, "monday");
  }
  return true;
}

it("applies the filter configuration example to Weekly sales", async () => {
  const fixture = await readFile(
    new URL("../../../../fixtures/client/apps/weekly-sales/app.yaml", import.meta.url),
    "utf8",
  );
  const example = OP_EXAMPLES["input.configure"];
  if (!example) {
    throw new Error("Missing filter example");
  }
  let doc: Document = parseDocument(fixture);
  for (const op of example.ops) {
    doc = applyOp(doc, op, "monday");
  }
  expect(doc.getIn(["inputs", "range", "required"])).toBe(true);
});
describe("app.edit focused help (#178)", () => {
  const fullSchema = describeCommand(appEdit).input;

  it.each(["stacked_bar", "stacked_area"] as const)(
    "explains percent stacking in %s component help",
    (component) => {
      const text = textOf(appEditHelp("app.edit  (write, editor)", fullSchema, { component }));
      expect(text).toContain("percent —");
      expect(text).toContain("100%");
    },
  );

  it("lists each op, component, dataset source and input type with focused help and a valid example", () => {
    const overview = textOf(appEditHelp("app.edit", fullSchema));
    for (const op of AppOp.anyOf.map((variant) => variant.properties.op.const)) {
      expect(overview).toContain(op);
      expect(textOf(appEditHelp("app.edit", fullSchema, { op }))).toContain(`app.edit op: ${op}`);
      expect(checkExample(OP_EXAMPLES[op])).toBe(true);
    }
    for (const type of COMPONENT_TYPES) {
      expect(overview).toContain(type);
      expect(textOf(appEditHelp("app.edit", fullSchema, { component: type }))).toContain(
        `app.edit component: ${type}`,
      );
      expect(checkExample(COMPONENT_EXAMPLES[type])).toBe(true);
    }
    for (const dataset of ["cube", "derived"]) {
      expect(overview).toContain(dataset);
      expect(textOf(appEditHelp("app.edit", fullSchema, { dataset }))).toContain(
        `app.edit dataset source: ${dataset}`,
      );
      expect(checkExample(DATASET_EXAMPLES[dataset])).toBe(true);
    }
    for (const input of ["date_range", "select", "number"]) {
      expect(overview).toContain(input);
      expect(textOf(appEditHelp("app.edit", fullSchema, { input }))).toContain(
        `app.edit input type: ${input}`,
      );
      expect(checkExample(INPUT_EXAMPLES[input])).toBe(true);
    }
  });

  it("prints the driver tree node shape once instead of six copies", () => {
    const needle = "Unique node identifier within this tree.";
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
