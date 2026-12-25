// An app whose page works figures out over its rows: a driver tree with a closed branch, a table
// with highlights, a line chart with reference lines, and scatter plots with a trendline.
export const DRIVER_APP = `id: sales
title: Weekly sales
owner: li@acme.com
access: { visibility: workspace }
inputs:
  range:
    type: date_range
    label: Date range
    default: { operator: in_last, count: 7, unit: day, completed: true, compare: previous_period }
datasets:
  totals:
    measures: [orders.revenue, orders.count, orders.aov, orders.web, orders.store, orders.margin]
    timeDimension: { dimension: orders.ordered_at, dateRange: $range }
    compare: true
  channels: { measures: [orders.revenue, orders.count], dimensions: [orders.channel] }
  goals:
    source: derived
    sql: SELECT 2 * min(orders_revenue) AS target, CAST(NULL AS DOUBLE) AS unset FROM channels
layout:
  - type: kpi
    id: margin
    at: { x: 0, y: 0, w: 12, h: 10 }
    better: higher
    dataset: totals
    field: orders.margin
  - type: driver_tree
    id: tree
    at: { x: 0, y: 10, w: 12, h: 10 }
    root:
      id: revenue
      dataset: totals
      field: orders.revenue
      relation: product
      children:
        - id: count
          dataset: totals
          field: orders.count
          relation: sum
          collapsed: true
          children:
            - { id: web, dataset: totals, field: orders.web }
            - { id: store, dataset: totals, field: orders.store }
        - { id: aov, dataset: totals, field: orders.aov }
  - type: table
    id: rows
    at: { x: 0, y: 20, w: 12, h: 10 }
    dataset: channels
    columns: [orders.channel, orders.revenue]
    highlight:
      - { when: { field: orders.revenue, op: gt, value: 250 }, cell: orders.revenue, color: good }
  - type: bar
    id: bars
    at: { x: 0, y: 30, w: 12, h: 10 }
    dataset: channels
    x: orders.channel
    y: [orders.revenue]
    reference_lines: [{ value: 200, label: Target }, { how: average }]
  - type: bar
    id: goal_bars
    at: { x: 0, y: 50, w: 12, h: 10 }
    dataset: channels
    x: orders.channel
    y: [orders.revenue]
    reference_lines:
      - { value: { dataset: goals, field: target }, label: Target }
      - { value: { dataset: goals, field: unset }, label: Stretch }
    layers:
      - { label: Orders, line: orders.count }
      - { dataset: goals, label: Goal, line: target }
  - type: scatter
    id: dots
    at: { x: 0, y: 40, w: 12, h: 10 }
    dataset: channels
    x: orders.count
    y: orders.revenue
    trendline: { how: linear }
`;
