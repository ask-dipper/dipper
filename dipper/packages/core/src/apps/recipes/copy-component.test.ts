// Unit tests for copying governed components (plus datasets and inputs) from another app.
import type { App, Component } from "@dipper/contracts";
import { describe, expect, it } from "bun:test";
import { checkApp } from "../check.ts";
import { isCopyableComponent, planComponentCopy } from "./copy-component.ts";

type Datasets = NonNullable<App["datasets"]>;

const SOURCE_APP: App = {
  id: "exec-overview",
  title: "Executive overview",
  inputs: {
    dates: {
      type: "date_range",
      label: "Period",
      default: { operator: "in_last", count: 6, unit: "month", completed: true },
    },
    channel: {
      type: "select",
      label: "Channel",
      options: { dimension: "sales.channel" },
    },
  },
  datasets: {
    revenue_raw: {
      measures: ["sales.net_revenue"],
      timeDimension: { dimension: "sales.happened_at", granularity: "month", dateRange: "$dates" },
      filters: [{ member: "sales.channel", operator: "equals", values: ["$channel"] }],
    },
    revenue_summary: {
      source: "derived",
      sql: "SELECT revenue_raw.net_revenue AS revenue_raw FROM revenue_raw WHERE $channel != '' AND channel != 'revenue_raw'",
    },
  },
  layout: [
    {
      id: "rev_line",
      type: "line",
      title: "Monthly net revenue",
      dataset: "revenue_summary",
      y: ["sales.net_revenue"],
      y_axis: { scale: "shared_rev", min: 0 },
      at: { x: 0, y: 0, w: 6, h: 16 },
    },
    { id: "hdr", type: "section", title: "Trends", at: { x: 0, y: 16, w: 12, h: 2 } },
  ],
};

const BLANK_DOC: App = {
  id: "march-review",
  title: "March review",
  document: {
    blocks: [{ id: "b1", type: "text", text: "" }],
  },
  layout: [],
};

function firstLayoutComponent(app: App): Component {
  if (!Array.isArray(app.layout) || app.layout[0] === undefined) {
    throw new Error("Expected component in layout");
  }
  return app.layout[0];
}

describe("planComponentCopy", () => {
  it("filters out sections, markdown notes, and driver trees as non-copyable", () => {
    expect(isCopyableComponent(firstLayoutComponent(SOURCE_APP))).toBe(true);
    expect(isCopyableComponent({ id: "s1", type: "section", title: "Heading" })).toBe(false);
    expect(isCopyableComponent({ id: "n1", type: "markdown", text: "Note" })).toBe(false);
    expect(
      isCopyableComponent({
        id: "t1",
        type: "driver_tree",
        root: { id: "r", label: "Revenue", dataset: "revenue_raw", field: "sales.net_revenue" },
      }),
    ).toBe(false);
    expect(isCopyableComponent({ id: "c1", type: "custom", source: "goal-tracker" })).toBe(false);
  });

  it("copies transitive datasets and inputs in order, strips grid at and shared scale", () => {
    const plan = planComponentCopy({
      targetApp: BLANK_DOC,
      sourceApp: SOURCE_APP,
      component: firstLayoutComponent(SOURCE_APP),
    });

    expect(plan.ops.map((op) => op.op)).toEqual([
      "input.add",
      "input.add",
      "dataset.add",
      "dataset.add",
    ]);
    expect(plan.component.id).toBe("rev_line");
    expect("at" in plan.component).toBe(false);
    expect("y_axis" in plan.component ? plan.component.y_axis : undefined).toEqual({
      min: 0,
    });
  });

  it("reuses identical inputs and renames conflicting inputs, datasets, and component ids", () => {
    const targetApp: App = {
      id: "march-review",
      title: "March review",
      inputs: {
        // Identical to SOURCE_APP.inputs.dates -> should be reused!
        dates: {
          type: "date_range",
          label: "Period",
          default: { operator: "in_last", count: 6, unit: "month", completed: true },
        },
        // Different definition with same name -> should be renamed to channel_2!
        channel: {
          type: "select",
          label: "Sales region",
          options: { dimension: "sales.region" },
        },
      },
      datasets: {
        // Different definition with same name -> should be renamed to revenue_raw_2!
        revenue_raw: { measures: ["orders.count"] },
      },
      document: {
        blocks: [
          {
            id: "b1",
            type: "component",
            component: {
              id: "rev_line",
              type: "kpi",
              dataset: "revenue_raw",
              field: "orders.count",
            },
          },
        ],
      },
      layout: [],
    };

    const plan = planComponentCopy({
      targetApp,
      sourceApp: SOURCE_APP,
      component: firstLayoutComponent(SOURCE_APP),
    });

    // Only channel_2 added (dates reused).
    const inputAdds = plan.ops.filter((op) => op.op === "input.add");
    expect(inputAdds.map((op) => op.name)).toEqual(["channel_2"]);

    // Datasets renamed and rewritten to point to channel_2 and revenue_raw_2.
    const dsAdds = plan.ops.filter((op) => op.op === "dataset.add");
    expect(dsAdds.map((op) => op.name)).toEqual(["revenue_raw_2", "revenue_summary"]);
    const rawAdd = dsAdds[0];
    const summaryAdd = dsAdds[1];
    expect(JSON.stringify(rawAdd?.dataset)).toContain("$channel_2");
    expect(JSON.stringify(rawAdd?.dataset)).toContain("$dates");
    expect(
      summaryAdd !== undefined && "sql" in summaryAdd.dataset ? summaryAdd.dataset.sql : "",
    ).toBe(
      "SELECT revenue_raw_2.net_revenue AS revenue_raw FROM revenue_raw_2 WHERE $channel_2 != '' AND channel != 'revenue_raw'",
    );

    // The component is renamed, as the document has one with its ID.
    expect(plan.component.id).toBe("rev_line_2");
  });

  it("rewrites renamed segmentInputs and leaves $range parameters untouched when a dataset is named range", () => {
    const sourceApp: App = {
      id: "seg-source",
      title: "Segments",
      inputs: {
        buyers: {
          type: "select",
          label: "Buyers",
          options: ["orders.repeat_buyers"],
        },
        range: {
          type: "date_range",
          label: "Range",
          default: { operator: "in_last", count: 3, unit: "month", completed: true },
        },
      },
      datasets: {
        range: {
          measures: ["orders.net_revenue"],
          segmentInputs: ["$buyers"],
          timeDimension: { dimension: "orders.created_at", dateRange: "$range" },
        },
        summary: {
          source: "derived",
          sql: "SELECT * FROM range WHERE created_at >= $range.start AND label != 'range'",
        },
      },
      layout: [
        {
          id: "k1",
          type: "kpi",
          title: "Revenue",
          dataset: "summary",
          field: "orders.net_revenue",
        },
      ],
    };
    const targetApp: App = {
      id: "doc",
      title: "Doc",
      inputs: {
        buyers: {
          type: "select",
          label: "Different buyers",
          options: ["orders.vip_buyers"],
        },
      },
      datasets: {
        range: { measures: ["orders.count"] },
      },
      document: { blocks: [{ id: "b1", type: "text", text: "" }] },
      layout: [],
    };
    const plan = planComponentCopy({
      targetApp,
      sourceApp,
      component: firstLayoutComponent(sourceApp),
    });
    const dsAdds = plan.ops.filter((op) => op.op === "dataset.add");
    const copiedCube = dsAdds.find((op) => op.name === "range_2");
    const copiedDerived = dsAdds.find((op) => op.name === "summary");
    expect(
      copiedCube !== undefined && "segmentInputs" in copiedCube.dataset
        ? copiedCube.dataset.segmentInputs
        : [],
    ).toEqual(["$buyers_2"]);
    expect(
      copiedDerived !== undefined && "sql" in copiedDerived.dataset
        ? copiedDerived.dataset.sql
        : "",
    ).toBe("SELECT * FROM range_2 WHERE created_at >= $range.start AND label != 'range'");
  });

  it("points a KPI's sparkline and comparison, and a map's layers, at the renamed datasets", () => {
    const names = ["areas", "trend", "goal"];
    const definitions = (measure: string): NonNullable<App["datasets"]> =>
      Object.fromEntries(names.map((name) => [name, { measures: [`${measure}.${name}`] }]));
    const copyOf = (component: Component): Component =>
      planComponentCopy({
        targetApp: { ...BLANK_DOC, datasets: definitions("orders") },
        sourceApp: { id: "src", title: "Src", datasets: definitions("sales"), layout: [component] },
        component,
      }).component;

    const at = { x: 0, y: 0, w: 6, h: 16 };
    const kpi = {
      id: "k",
      type: "kpi",
      dataset: "areas",
      field: "sales.areas",
      sparkline: "trend",
      compare: { label: "Goal", dataset: "goal" },
    } satisfies Component;
    expect(copyOf({ ...kpi, at })).toEqual({
      ...kpi,
      dataset: "areas_2",
      sparkline: "trend_2",
      compare: { label: "Goal", dataset: "goal_2" },
    });
    const map = {
      id: "m",
      type: "map",
      dataset: "areas",
      metro: "cbsa",
      value: "sales.areas",
      states: { dataset: "trend", code: "state" },
      counties: { dataset: "goal", code: "county" },
    } satisfies Component;
    expect(copyOf({ ...map, at })).toEqual({
      ...map,
      dataset: "areas_2",
      states: { dataset: "trend_2", code: "state" },
      counties: { dataset: "goal_2", code: "county" },
    });
  });

  /** The datasets the target has once the copy of a table over `der` is in it, which must be valid. */
  function copiedInto(target: Datasets, source: Datasets) {
    const component: Component = { id: "t", type: "table", dataset: "der" };
    const plan = planComponentCopy({
      targetApp: { id: "doc", title: "Doc", datasets: target, layout: [] },
      sourceApp: { id: "src", title: "Src", datasets: source, layout: [component] },
      component,
    });
    const datasets = { ...target };
    for (const op of plan.ops) {
      if (op.op === "dataset.add") {
        datasets[op.name] = op.dataset;
      }
    }
    const layout = [{ ...plan.component, at: { x: 0, y: 0, w: 6, h: 16 } }];
    expect(checkApp({ id: "doc", title: "Doc", datasets, layout }, "monday")).toMatchObject({
      ok: true,
    });
    return datasets;
  }
  const cubes = {
    rev: { measures: ["orders.count"] },
    rev_card: { measures: ["orders.count"], segments: ["orders.returning"] },
  };
  const mapped: Datasets = {
    ...cubes,
    der: {
      source: "derived",
      sql: "select rev.orders_count from rev",
      sources: { rev: "rev_card" },
    },
  };

  it("names the dataset a derived one's table stands for in the copied SQL", () => {
    expect(copiedInto({}, mapped)).toEqual({
      rev_card: cubes.rev_card,
      der: { source: "derived", sql: "select rev_card.orders_count from rev_card" },
    });
  });

  it("never reads the target's own datasets through a derived one's table names", () => {
    const target: Datasets = {
      rev: { measures: ["ads.spend"] },
      rev_card: { measures: ["ads.clicks"] },
    };
    expect(copiedInto(target, mapped)).toEqual({
      ...target,
      rev_card_2: cubes.rev_card,
      der: { source: "derived", sql: "select rev_card_2.orders_count from rev_card_2" },
    });
  });

  it("names the datasets of tables listed with commas", () => {
    const goal_card = { measures: ["ads.x"] };
    const target: Datasets = { goal: { measures: ["ads.spend"] } };
    const listed = "select orders_count, ads_x from rev, goal";
    const der = (sql: string) => ({ source: "derived" as const, sql });
    expect(
      copiedInto(target, {
        rev: cubes.rev,
        goal: { measures: ["ads.clicks"] },
        goal_card,
        der: { ...der(listed), sources: { goal: "goal_card" } },
      }),
    ).toEqual({
      ...target,
      rev: cubes.rev,
      goal_card,
      der: der("select orders_count, ads_x from rev, goal_card"),
    });
    expect(copiedInto(target, { rev: cubes.rev, goal: goal_card, der: der(listed) })).toEqual({
      ...target,
      rev: cubes.rev,
      goal_2: goal_card,
      der: der("select orders_count, ads_x from rev, goal_2"),
    });
  });

  it("keeps two tables that stand for one dataset apart", () => {
    const sql = "select * from rev join rev_card on rev.orders_count = rev_card.orders_count";
    const target: Datasets = {
      rev: { measures: ["ads.spend"] },
      rev_card: { measures: ["ads.clicks"] },
    };
    expect(
      copiedInto(target, {
        ...mapped,
        der: { source: "derived", sql, sources: { rev: "rev_card" } },
      }),
    ).toEqual({
      ...target,
      rev_2: cubes.rev,
      rev_card_2: cubes.rev_card,
      der: {
        source: "derived",
        sql: "select * from rev_2 join rev_card_2 on rev_2.orders_count = rev_card_2.orders_count",
        sources: { rev_2: "rev_card_2" },
      },
    });
  });
});
