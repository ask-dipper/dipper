// Unit tests for copying governed components (plus datasets and inputs) from another app.
import type { App, Component } from "@dipper/contracts";
import { describe, expect, it } from "bun:test";
import { isCopyableComponent, planComponentCopy } from "./copy-component.ts";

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

const BLANK: App = {
  id: "march-review",
  title: "March review",
  layout: [],
};

function firstLayoutComponent(app: App): Component {
  if (!Array.isArray(app.layout) || app.layout[0] === undefined) {
    throw new Error("Expected component in layout");
  }
  return app.layout[0];
}

describe("planComponentCopy", () => {
  it("brings the dataset a target line and a layer read, under a name the app has free", () => {
    const goals = { measures: ["goals.revenue"] };
    const { ops, component } = planComponentCopy({
      sourceApp: { ...SOURCE_APP, datasets: { ...SOURCE_APP.datasets, goals } },
      targetApp: { ...BLANK, datasets: { goals: { measures: ["goals.orders"] } } },
      component: {
        ...{ id: "rev", type: "bar", dataset: "goals", y: ["goals.revenue"] },
        reference_lines: [{ value: { dataset: "goals", field: "goals.revenue" } }],
        layers: [{ dataset: "goals", label: "Goal", line: "goals.revenue" }],
      },
    });
    expect(ops).toEqual([{ op: "dataset.add", name: "goals_2", dataset: goals }]);
    expect(component).toMatchObject({
      dataset: "goals_2",
      reference_lines: [{ value: { dataset: "goals_2", field: "goals.revenue" } }],
      layers: [{ dataset: "goals_2", label: "Goal", line: "goals.revenue" }],
    });
  });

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
      layout: [
        {
          id: "rev_line",
          type: "kpi",
          dataset: "revenue_raw",
          field: "orders.count",
          at: { x: 0, y: 0, w: 3, h: 4 },
        },
      ],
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

  it("keeps a derived dataset reading the source its card's filters picked", () => {
    // input.configure gives one card its own source: the SQL still says sales, and reads sales_2.
    const sourceApp: App = {
      id: "src",
      title: "Src",
      datasets: {
        sales: { measures: ["sales.net_revenue"] },
        sales_2: { measures: ["sales.net_revenue"], segments: ["sales.online"] },
        online: {
          source: "derived",
          sources: { sales: "sales_2" },
          sql: "SELECT sum(sales.sales_net_revenue) AS total FROM sales",
        },
      },
      layout: [],
    };
    const component: Component = { id: "k", type: "kpi", dataset: "online", field: "total" };
    const copied = (datasets?: App["datasets"]): unknown[] =>
      planComponentCopy({
        targetApp: datasets === undefined ? BLANK : { ...BLANK, datasets },
        sourceApp,
        component,
      }).ops.map((op) => (op.op === "dataset.add" ? [op.name, op.dataset] : op));
    const online = (from: string) => ({
      source: "derived",
      sql: `SELECT sum(${from}.sales_net_revenue) AS total FROM ${from}`,
    });
    const filtered = sourceApp.datasets?.["sales_2"];
    expect(copied()).toEqual([
      ["sales_2", filtered],
      ["online", online("sales_2")],
    ]);
    const taken = { measures: ["orders.count"] };
    expect(copied({ sales: taken, sales_2: taken })).toEqual([
      ["sales_2_2", filtered],
      ["online", online("sales_2_2")],
    ]);
  });

  it("refuses SQL that its card's filters leave reading one dataset under two names", () => {
    const sourceApp: App = {
      id: "src",
      title: "Src",
      datasets: {
        online: { measures: ["sales.net_revenue"], segments: ["sales.online"] },
        everything: { measures: ["sales.net_revenue"] },
        share: {
          source: "derived",
          sources: { online: "everything" },
          sql: "SELECT online.sales_net_revenue / everything.sales_net_revenue AS share FROM online, everything",
        },
      },
      layout: [],
    };
    const component: Component = { id: "k", type: "kpi", dataset: "share", field: "share" };
    expect(() => planComponentCopy({ targetApp: BLANK, sourceApp, component })).toThrow(
      "share reads everything under two names",
    );
  });

  it("points a KPI's sparkline and comparison, and a map's layers, at the renamed datasets", () => {
    const names = ["areas", "trend", "goal"];
    const definitions = (measure: string): NonNullable<App["datasets"]> =>
      Object.fromEntries(names.map((name) => [name, { measures: [`${measure}.${name}`] }]));
    const copyOf = (component: Component): Component =>
      planComponentCopy({
        targetApp: { ...BLANK, datasets: definitions("orders") },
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
});
