import { describe, expect, it } from "bun:test";
import { parseDocument, type Document } from "yaml";
import { answerOps } from "../add-answer.ts";
import { checkApp } from "../check.ts";
import { applyOp } from "./apply.ts";

const DOC_YAML = `id: march-review
title: March business review
icon: file-text
inputs:
  dates:
    type: date_range
    default: { operator: in_last, count: 6, unit: month, completed: true }
datasets:
  monthly:
    measures: [orders.revenue]
    timeDimension: { dimension: orders.created_at, granularity: month, dateRange: $dates }
document:
  blocks:
    - id: intro
      type: text
      text: Revenue grew in March.
    - id: rev_block
      type: component
      component:
        id: rev_trend
        type: line
        title: Net revenue
        dataset: monthly
        x: orders.created_at
        y: [orders.revenue]
layout: []
`;

function apply(yaml: string, op: Parameters<typeof applyOp>[1]): string {
  return applyOp(parseDocument(yaml), op, "monday").toString();
}

describe("document apps and block ops", () => {
  it("validates a document app with prose and component blocks", () => {
    const checked = checkApp(parseDocument(DOC_YAML).toJS(), "monday");
    expect(checked.ok).toBe(true);
  });

  it("rejects a document app that also holds grid components or a grid at", () => {
    const withGrid = parseDocument(DOC_YAML);
    withGrid.set("layout", [
      { id: "extra", type: "markdown", text: "Nope", at: { x: 0, y: 0, w: 4, h: 4 } },
    ]);
    expect(checkApp(withGrid.toJS(), "monday").ok).toBe(false);

    const withAt = parseDocument(DOC_YAML);
    withAt.setIn(["document", "blocks", 1, "component", "at"], { x: 0, y: 0, w: 12, h: 20 });
    expect(checkApp(withAt.toJS(), "monday").ok).toBe(false);
  });

  it("rejects duplicate block ids and invalid dataset references inside component blocks", () => {
    const dupBlock = parseDocument(DOC_YAML);
    dupBlock.addIn(["document", "blocks"], { id: "intro", type: "divider" });
    expect(checkApp(dupBlock.toJS(), "monday").ok).toBe(false);

    const badDataset = parseDocument(DOC_YAML);
    badDataset.setIn(["document", "blocks", 1, "component", "dataset"], "missing");
    expect(checkApp(badDataset.toJS(), "monday").ok).toBe(false);

    const withTree = parseDocument(DOC_YAML);
    withTree.addIn(["document", "blocks"], {
      id: "tree_block",
      type: "component",
      component: {
        id: "rev_tree",
        type: "driver_tree",
        root: {
          id: "root",
          label: "Net revenue",
          dataset: "revenue",
          field: "sales.net_revenue",
        },
      },
    });
    const treeCheck = checkApp(withTree.toJS(), "monday");
    expect(treeCheck.ok).toBe(false);
    expect(
      treeCheck.ok
        ? false
        : treeCheck.problems.some((problem) =>
            problem.includes("Driver trees aren't supported inside documents"),
          ),
    ).toBe(true);

    const withCode = parseDocument(DOC_YAML);
    withCode.addIn(["document", "blocks"], {
      id: "code_block",
      type: "component",
      component: { id: "ring", type: "custom", source: "components/ring/index.tsx" },
    });
    expect(JSON.stringify(checkApp(withCode.toJS(), "monday"))).toContain(
      "Custom components aren't supported inside documents",
    );
  });

  it("replaces the expected block list atomically and refuses stale selections", () => {
    const blocks = Array.from({ length: 200 }, (_, i) => ({
      id: `b${String(i)}`,
      type: "text" as const,
      text: String(i),
    }));
    const op = { op: "document.block.replace" as const, expected: ["intro", "rev_block"], blocks };
    const full = apply(DOC_YAML, op);
    expect(parseDocument(full).toJS()).toMatchObject({ document: { blocks } });
    expect(() => apply(full, op)).toThrow("changed");
  });

  it("adds, updates, moves, and removes blocks in a document", () => {
    const added = apply(DOC_YAML, {
      op: "document.block.add",
      position: 1,
      block: { id: "section_one", type: "heading", text: "Where growth came from" },
    });
    expect(added.indexOf("section_one")).toBeGreaterThan(added.indexOf("intro"));
    expect(added.indexOf("section_one")).toBeLessThan(added.indexOf("rev_block"));

    const updated = apply(added, {
      op: "document.block.update",
      id: "rev_block",
      set: { aside: "East led the gain." },
    });
    expect(updated).toContain("aside: East led the gain.");

    const moved = apply(updated, {
      op: "document.block.move",
      id: "rev_block",
      position: 0,
    });
    expect(moved.indexOf("rev_block")).toBeLessThan(moved.indexOf("intro"));

    const removed = apply(moved, {
      op: "document.block.remove",
      id: "section_one",
    });
    expect(removed).not.toContain("section_one");
  });

  it("supports heading levels, list blocks, and in-place block type conversion", () => {
    const withH1 = apply(DOC_YAML, {
      op: "document.block.update",
      id: "intro",
      set: { type: "heading", level: 1, text: "March highlights" },
    });
    expect(withH1).toContain("type: heading");
    expect(withH1).toContain("level: 1");

    const asBullet = apply(withH1, {
      op: "document.block.update",
      id: "intro",
      set: { type: "bullet", level: null, text: "Wholesale led growth" },
    });
    expect(asBullet).toContain("type: bullet");
    expect(asBullet).not.toContain("level:");

    const withNumbered = apply(asBullet, {
      op: "document.block.add",
      position: 1,
      block: { id: "step_one", type: "numbered", text: "Confirm April inventory" },
    });
    expect(withNumbered).toContain("type: numbered");

    const asDivider = apply(withNumbered, {
      op: "document.block.update",
      id: "step_one",
      set: { type: "divider", text: null },
    });
    expect(asDivider).toContain("type: divider");
  });

  it("updates an embedded component in place with component.update", () => {
    const updated = apply(DOC_YAML, {
      op: "component.update",
      id: "rev_trend",
      set: { title: "Monthly net revenue" },
    });
    expect(updated).toContain("title: Monthly net revenue");
  });

  it("refuses grid layout ops on a document and document ops on a grid app", () => {
    expect(() =>
      apply(DOC_YAML, {
        op: "component.add",
        component: { id: "note", type: "markdown", text: "Nope" },
      }),
    ).toThrow(/document\.block/);

    const gridYaml = "id: sales\ntitle: Sales\nlayout: []\n";
    expect(() =>
      apply(gridYaml, {
        op: "document.block.add",
        block: { id: "b1", type: "text", text: "Hi" },
      }),
    ).toThrow(/not a document|isn't a document/i);
  });

  it("rejects an app that declares both document and custom", () => {
    const result = checkApp(
      {
        id: "mixed",
        title: "Mixed",
        layout: [],
        document: { blocks: [{ id: "b1", type: "text", text: "Hi" }] },
        custom: { version: 1, runtime: "v1", entry: "src/index.tsx", capabilities: {} },
      },
      "monday",
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.problems.join(" ")).toMatch(/cannot also be a custom app/i);
  });

  it("validates inline metric tokens and prevents removing datasets they read", () => {
    const valid = checkApp(
      {
        id: "review",
        title: "Review",
        layout: [],
        datasets: { totals: { measures: ["orders.revenue"] } },
        document: {
          blocks: [
            { id: "lead", type: "text", text: "Revenue was {{metric:totals:orders.revenue}}." },
          ],
        },
      },
      "monday",
    );
    expect(valid.ok).toBe(true);

    const missingDs = checkApp(
      {
        id: "review",
        title: "Review",
        layout: [],
        datasets: {},
        document: {
          blocks: [
            { id: "lead", type: "text", text: "Revenue was {{metric:totals:orders.revenue}}." },
          ],
        },
      },
      "monday",
    );
    expect(missingDs.ok).toBe(false);
    expect(missingDs.ok ? "" : missingDs.problems.join(" ")).toMatch(/dataset totals/i);

    const missingMeasure = checkApp(
      {
        id: "review",
        title: "Review",
        layout: [],
        datasets: { totals: { measures: ["orders.count"] } },
        document: {
          blocks: [
            { id: "lead", type: "text", text: "Revenue was {{metric:totals:orders.revenue}}." },
          ],
        },
      },
      "monday",
    );
    expect(missingMeasure.ok).toBe(false);
    expect(missingMeasure.ok ? "" : missingMeasure.problems.join(" ")).toMatch(/orders\.revenue/i);
  });

  it("emits document.block.add when adding a chat answer to a document app", () => {
    const checked = checkApp(parseDocument(DOC_YAML).toJS(), "monday");
    expect(checked.ok).toBe(true);
    const app = checked.ok ? checked.app : undefined;
    expect(app).toBeDefined();
    if (app === undefined) {
      return;
    }
    const added = answerOps(app, {
      dataset: { measures: ["orders.count"] },
      component: { type: "kpi", title: "Orders", field: "orders.count" },
    });
    const lastOp = added.ops.at(-1);
    expect(lastOp?.op).toBe("document.block.add");
    let doc: Document = parseDocument(DOC_YAML);
    for (const op of added.ops) {
      doc = applyOp(doc, op, "monday");
    }
    const after = checkApp(doc.toJS(), "monday");
    expect(after.ok).toBe(true);
  });
});
