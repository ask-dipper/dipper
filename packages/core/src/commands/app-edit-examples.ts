// Working examples for every app.edit op, component type, dataset source, and input type.
// Tested against both the app.edit input schema and applyOp so help never drifts from reality.
import type { AppOp } from "@dipper/contracts";

import { basketPairsSql } from "./basket-pairs-example.ts";

export interface AppEditExample {
  readonly app: string;
  readonly ops: readonly AppOp[];
}

export const COMPONENT_EXAMPLES: Readonly<Record<string, AppEditExample>> = {
  kpi: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "rev_kpi",
          type: "kpi",
          title: "Net revenue",
          dataset: "kpis",
          field: "orders.revenue",
          compare: { label: "gross", field: "orders.gross_revenue" },
          sparkline: true,
        },
      },
    ],
  },
  line: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "rev_line",
          type: "line",
          title: "Revenue over time",
          dataset: "daily",
          x: "orders.created_at",
          y: ["orders.revenue"],
        },
      },
    ],
  },
  bar: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "channel_bar",
          type: "bar",
          title: "Revenue by channel",
          dataset: "by_channel",
          x: "orders.channel",
          y: ["orders.revenue"],
        },
      },
    ],
  },
  stacked_bar: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "channel_stacked_bar",
          type: "stacked_bar",
          title: "Revenue by channel",
          dataset: "by_channel",
          x: "orders.channel",
          y: ["orders.revenue", "orders.discounts"],
        },
      },
    ],
  },
  area: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "rev_area",
          type: "area",
          title: "Revenue trend",
          dataset: "daily",
          x: "orders.created_at",
          y: ["orders.revenue"],
        },
      },
    ],
  },
  stacked_area: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "rev_stacked_area",
          type: "stacked_area",
          title: "Revenue and discounts",
          dataset: "daily",
          x: "orders.created_at",
          y: ["orders.revenue", "orders.discounts"],
        },
      },
    ],
  },
  combo: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "rev_combo",
          type: "combo",
          title: "Revenue and orders",
          dataset: "daily",
          x: "orders.created_at",
          bars: ["orders.revenue"],
          lines: ["orders.count"],
        },
      },
    ],
  },
  map: {
    app: "sales-by-area",
    ops: [
      {
        op: "dataset.add",
        name: "by_state",
        dataset: {
          measures: ["sales.net_revenue"],
          dimensions: ["geo_states.state_code"],
          filters: [{ member: "geo_states.state_code", operator: "set" }],
        },
      },
      {
        op: "component.add",
        component: {
          id: "revenue",
          type: "map",
          dataset: "by_state",
          title: "Net revenue by state",
          geography: "geo_states.state_code",
          value: "sales.net_revenue",
        },
      },
    ],
  },
  sankey: {
    app: "basket-paths",
    ops: [
      {
        op: "dataset.add",
        name: "basket_pairs",
        dataset: { source: "derived", sql: basketPairsSql },
      },
      {
        op: "component.add",
        component: {
          id: "colors",
          type: "sankey",
          dataset: "basket_pairs",
          stages: ["First basket", "Second basket"],
          source_stage: "from_stage",
          source: "first_color",
          target_stage: "to_stage",
          target: "next_color",
          value: "pair_count",
          unit: "color pairs",
        },
      },
    ],
  },
  scatter: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "rev_scatter",
          type: "scatter",
          title: "Orders vs revenue",
          dataset: "by_channel",
          x: "orders.count",
          y: "orders.revenue",
          group: "orders.channel",
        },
      },
    ],
  },
  driver_tree: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "new_tree",
          type: "driver_tree",
          title: "Net revenue drivers",
          root: {
            id: "net_rev",
            label: "Net revenue",
            dataset: "kpis",
            field: "orders.revenue",
            relation: "signed_sum",
            children: [
              {
                id: "gross_rev",
                label: "Gross revenue",
                dataset: "kpis",
                field: "orders.gross_revenue",
                sign: "add",
              },
              {
                id: "discounts",
                label: "Discounts",
                dataset: "kpis",
                field: "orders.discounts",
                sign: "subtract",
                direction: "down_is_good",
              },
            ],
          },
        },
      },
    ],
  },
  table: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "channel_table",
          type: "table",
          title: "Channel breakdown",
          dataset: "by_channel",
          columns: ["orders.channel", "orders.revenue", "orders.count"],
        },
      },
    ],
  },
  dynamic_summary: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "weekly_highlights",
          type: "dynamic_summary",
          title: "Weekly highlights",
          prompt: "Summarize the largest changes in revenue and orders in three sentences.",
          refresh: { kind: "weekly", weekday: 1, time: "08:00" },
        },
      },
    ],
  },
  markdown: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "note_md",
          type: "markdown",
          text: "## Summary\nNet revenue after discounts.",
        },
      },
    ],
  },
  custom: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.code",
        name: "channel-list",
        files: {
          "index.tsx":
            'import { EmptyState } from "@dipper/kit";\nimport type { ComponentProps } from "@dipper/component-sdk";\n\nexport default function ChannelList({ data, format }: ComponentProps) {\n  if (data === undefined || data.rows.length === 0) return <EmptyState />;\n  const [name, amount] = data.columns;\n  return (\n    <ul>\n      {data.rows.map((row, i) => (\n        <li key={i}>{format(row[name.name], name)}: {format(row[amount.name], amount)}</li>\n      ))}\n    </ul>\n  );\n}\n',
        },
      },
      {
        op: "component.add",
        component: {
          id: "channel_list",
          type: "custom",
          title: "Revenue by channel",
          source: "components/channel-list/index.tsx",
          dataset: "by_channel",
        },
      },
    ],
  },
  section: {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "sec_overview",
          type: "section",
          title: "Overview",
        },
      },
    ],
  },
};

export const DATASET_EXAMPLES: Readonly<Record<string, AppEditExample>> = {
  cube: {
    app: "weekly-sales",
    ops: [
      {
        op: "dataset.add",
        name: "sales_daily",
        dataset: {
          source: "cube",
          measures: ["orders.revenue", "orders.count"],
          timeDimension: {
            dimension: "orders.created_at",
            granularity: "day",
            dateRange: "$dates",
          },
          compare: true,
        },
      },
    ],
  },
  derived: {
    app: "weekly-sales",
    ops: [
      {
        op: "dataset.add",
        name: "channel_share",
        dataset: {
          source: "derived",
          sql: "SELECT orders_channel, orders_revenue / NULLIF(SUM(orders_revenue) OVER (), 0) AS share FROM by_channel",
        },
      },
    ],
  },
};

export const INPUT_EXAMPLES: Readonly<Record<string, AppEditExample>> = {
  date_range: {
    app: "weekly-sales",
    ops: [
      {
        op: "input.add",
        name: "period",
        input: {
          type: "date_range",
          label: "Date range",
          default: {
            operator: "in_last",
            count: 30,
            unit: "day",
            compare: "previous_period",
          },
        },
      },
    ],
  },
  select: {
    app: "weekly-sales",
    ops: [
      {
        op: "input.add",
        name: "channel",
        input: {
          type: "select",
          label: "Channel",
          options: ["web", "retail"],
          default: "web",
        },
      },
    ],
  },
  number: {
    app: "weekly-sales",
    ops: [
      {
        op: "input.add",
        name: "min_orders",
        input: {
          type: "number",
          label: "Minimum orders",
          default: 10,
        },
      },
    ],
  },
};

export const OP_EXAMPLES: Readonly<Record<string, AppEditExample>> = {
  "component.add": {
    app: "weekly-sales",
    ops: [
      {
        op: "component.add",
        component: {
          id: "rev_kpi",
          type: "kpi",
          title: "Net revenue",
          dataset: "kpis",
          field: "orders.revenue",
          compare: { label: "gross", field: "orders.gross_revenue" },
          sparkline: true,
        },
      },
    ],
  },
  "component.update": {
    app: "weekly-sales",
    ops: [{ op: "component.update", id: "rev", set: { title: "Total revenue" } }],
  },
  "component.remove": {
    app: "weekly-sales",
    ops: [{ op: "component.remove", id: "rev" }],
  },
  "component.code": {
    app: "weekly-sales",
    ops: [
      {
        op: "component.code",
        name: "channel-list",
        patches: [
          { path: "index.tsx", find: "<ul>", replace: '<ul className="flex flex-col gap-2">' },
        ],
      },
    ],
  },
  "layout.move": {
    app: "weekly-sales",
    ops: [{ op: "layout.move", id: "rev", x: 0, y: 0 }],
  },
  "layout.resize": {
    app: "weekly-sales",
    ops: [{ op: "layout.resize", id: "rev", w: 6, h: 6 }],
  },
  "dataset.add": {
    app: "weekly-sales",
    ops: [
      {
        op: "dataset.add",
        name: "sales_daily",
        dataset: {
          source: "cube",
          measures: ["orders.revenue", "orders.count"],
          timeDimension: {
            dimension: "orders.created_at",
            granularity: "day",
            dateRange: "$dates",
          },
          compare: true,
        },
      },
    ],
  },
  "dataset.update": {
    app: "weekly-sales",
    ops: [{ op: "dataset.update", name: "kpis", set: { compare: true } }],
  },
  "dataset.remove": {
    app: "weekly-sales",
    ops: [{ op: "dataset.remove", name: "unused" }],
  },
  "input.add": {
    app: "weekly-sales",
    ops: [
      {
        op: "input.add",
        name: "period",
        input: {
          type: "date_range",
          label: "Date range",
          default: {
            operator: "in_last",
            count: 30,
            unit: "day",
            compare: "previous_period",
          },
        },
      },
    ],
  },
  "input.configure": {
    app: "weekly-sales",
    ops: [{ op: "input.configure", name: "range", set: { required: true }, connections: [] }],
  },
  "input.update": {
    app: "weekly-sales",
    ops: [{ op: "input.update", name: "dates", set: { label: "Reporting period" } }],
  },
  "input.remove": {
    app: "weekly-sales",
    ops: [{ op: "input.remove", name: "unused_input" }],
  },
  "callout.add": {
    app: "weekly-sales",
    ops: [
      {
        op: "callout.add",
        callout: { id: "c1", text: "Confirm revenue definition with finance.", by: "Dipper" },
      },
    ],
  },
  "callout.update": {
    app: "weekly-sales",
    ops: [{ op: "callout.update", callout: "existing_callout", set: { text: "Updated note." } }],
  },
  "callout.remove": {
    app: "weekly-sales",
    ops: [{ op: "callout.remove", callout: "existing_callout" }],
  },
  "driver_tree.node.add": {
    app: "weekly-sales",
    ops: [
      {
        op: "driver_tree.node.add",
        component: "tree",
        parent: "orders_node",
        node: {
          id: "discounts_node",
          label: "Discounts",
          dataset: "kpis",
          field: "orders.discounts",
        },
      },
    ],
  },
  "driver_tree.node.update": {
    app: "weekly-sales",
    ops: [
      {
        op: "driver_tree.node.update",
        component: "tree",
        node: "orders_node",
        set: { label: "Total orders", direction: "up_is_good" },
      },
    ],
  },
  "driver_tree.node.remove": {
    app: "weekly-sales",
    ops: [{ op: "driver_tree.node.remove", component: "tree", node: "aov_node" }],
  },
  "driver_tree.node.move": {
    app: "weekly-sales",
    ops: [{ op: "driver_tree.node.move", component: "tree", node: "aov_node", position: 0 }],
  },
  "document.block.add": {
    app: "march-review",
    ops: [
      {
        op: "document.block.add",
        position: 1,
        block: { id: "outlook", type: "heading", text: "April outlook" },
      },
    ],
  },
  "document.block.update": {
    app: "march-review",
    ops: [
      {
        op: "document.block.update",
        id: "intro",
        set: { text: "Revenue rose across both regions in March." },
      },
    ],
  },
  "document.block.move": {
    app: "march-review",
    ops: [{ op: "document.block.move", id: "closing", position: 0 }],
  },
  "document.block.replace": {
    app: "march-review",
    ops: [
      {
        op: "document.block.replace",
        expected: ["intro", "closing"],
        blocks: [{ id: "summary", type: "text", text: "March review" }],
      },
    ],
  },
  "document.block.remove": {
    app: "march-review",
    ops: [{ op: "document.block.remove", id: "closing" }],
  },
};
