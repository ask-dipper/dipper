import { parseDocument } from "yaml";
import { describe, expect, it } from "bun:test";
import { applyOp } from "./apply.ts";

const BASE = `id: drivers
title: Revenue drivers
inputs:
  dates:
    type: date_range
    default: { operator: in_last, count: 30, unit: day }
datasets:
  kpis:
    measures:
      - orders.revenue
      - orders.count
      - orders.avg_value
      - orders.discounts
    timeDimension:
      dimension: orders.created_at
      dateRange: $dates
layout:
  fill:
    id: rev_tree
    type: driver_tree
    title: Revenue
    root:
      id: net_rev
      dataset: kpis
      field: orders.revenue
      relation: product
      children:
        - id: orders
          dataset: kpis
          field: orders.count
        - id: aov
          dataset: kpis
          field: orders.avg_value
`;

function apply(yaml: string, op: Parameters<typeof applyOp>[1]): string {
  return applyOp(parseDocument(yaml), op, "monday").toString();
}

describe("driver_tree node ops", () => {
  it("adds a node with children and respects position", () => {
    const added = apply(BASE, {
      op: "driver_tree.node.add",
      component: "rev_tree",
      parent: "orders",
      node: {
        id: "paid_orders",
        label: "Paid orders",
        dataset: "kpis",
        field: "orders.count",
        children: [
          {
            id: "search_orders",
            dataset: "kpis",
            field: "orders.count",
          },
        ],
      },
    });
    expect(added).toContain("id: paid_orders");
    expect(added).toContain("id: search_orders");

    const insertedFirst = apply(added, {
      op: "driver_tree.node.add",
      component: "rev_tree",
      parent: "orders",
      position: 0,
      node: {
        id: "organic_orders",
        dataset: "kpis",
        field: "orders.count",
      },
    });
    expect(insertedFirst.indexOf("organic_orders")).toBeLessThan(
      insertedFirst.indexOf("paid_orders"),
    );
  });

  it("updates node fields and removes fields set to null", () => {
    const updated = apply(BASE, {
      op: "driver_tree.node.update",
      component: "rev_tree",
      node: "orders",
      set: {
        label: "Total orders",
        subtitle: "All channels",
        direction: "up_is_good",
        sparkline: true,
        format: { style: "number", decimals: 0 },
      },
    });
    expect(updated).toContain("label: Total orders");
    expect(updated).toContain("subtitle: All channels");
    expect(updated).toContain("sparkline: true");

    const cleared = apply(updated, {
      op: "driver_tree.node.update",
      component: "rev_tree",
      node: "orders",
      set: { subtitle: null, sparkline: null },
    });
    expect(cleared).not.toContain("subtitle:");
    expect(cleared).not.toContain("sparkline:");
  });

  it("removes a node and its subtree, and tidies an empty parent", () => {
    const withSubtree = apply(BASE, {
      op: "driver_tree.node.add",
      component: "rev_tree",
      parent: "orders",
      node: {
        id: "paid",
        dataset: "kpis",
        field: "orders.count",
        children: [{ id: "paid_sub", dataset: "kpis", field: "orders.count" }],
      },
    });
    const removed = apply(withSubtree, {
      op: "driver_tree.node.remove",
      component: "rev_tree",
      node: "paid",
    });
    expect(removed).not.toContain("paid_sub");
    expect(removed).not.toContain("id: paid");
  });

  it("moves a node to a new position or parent", () => {
    const reordered = apply(BASE, {
      op: "driver_tree.node.move",
      component: "rev_tree",
      node: "aov",
      position: 0,
    });
    expect(reordered.indexOf("id: aov")).toBeLessThan(reordered.indexOf("id: orders"));

    const withTwoChildren = apply(
      apply(BASE, {
        op: "driver_tree.node.add",
        component: "rev_tree",
        parent: "orders",
        node: { id: "c1", dataset: "kpis", field: "orders.count" },
      }),
      {
        op: "driver_tree.node.add",
        component: "rev_tree",
        parent: "orders",
        node: { id: "c2", dataset: "kpis", field: "orders.count" },
      },
    );
    const moved = apply(withTwoChildren, {
      op: "driver_tree.node.move",
      component: "rev_tree",
      node: "c2",
      parent: "aov",
    });
    expect(moved.indexOf("id: c2")).toBeGreaterThan(moved.indexOf("id: aov"));
  });

  it("refuses duplicate node ids", () => {
    expect(() =>
      apply(BASE, {
        op: "driver_tree.node.add",
        component: "rev_tree",
        parent: "orders",
        node: { id: "aov", dataset: "kpis", field: "orders.avg_value" },
      }),
    ).toThrow(/duplicate node id aov/);
  });

  it("refuses exceeding the 6-level depth limit", () => {
    const deep = apply(BASE, {
      op: "driver_tree.node.add",
      component: "rev_tree",
      parent: "orders",
      node: {
        id: "l3",
        dataset: "kpis",
        field: "orders.count",
        children: [
          {
            id: "l4",
            dataset: "kpis",
            field: "orders.count",
            children: [
              {
                id: "l5",
                dataset: "kpis",
                field: "orders.count",
                children: [{ id: "l6", dataset: "kpis", field: "orders.count" }],
              },
            ],
          },
        ],
      },
    });
    expect(() =>
      apply(deep, {
        op: "driver_tree.node.add",
        component: "rev_tree",
        parent: "l6",
        node: { id: "l7", dataset: "kpis", field: "orders.count" },
      }),
    ).toThrow(/6-level depth limit/);
  });

  it("refuses removing the root, moving into a descendant, or changing children via update", () => {
    expect(() =>
      apply(BASE, { op: "driver_tree.node.remove", component: "rev_tree", node: "net_rev" }),
    ).toThrow(/root node/);

    expect(() =>
      apply(BASE, {
        op: "driver_tree.node.update",
        component: "rev_tree",
        node: "orders",
        set: { children: [] },
      }),
    ).toThrow(/driver_tree\.node\.add/);

    const withChild = apply(BASE, {
      op: "driver_tree.node.add",
      component: "rev_tree",
      parent: "orders",
      node: { id: "sub_orders", dataset: "kpis", field: "orders.count" },
    });
    expect(() =>
      apply(withChild, {
        op: "driver_tree.node.move",
        component: "rev_tree",
        node: "orders",
        parent: "sub_orders",
      }),
    ).toThrow(/descendants/);
  });
});
