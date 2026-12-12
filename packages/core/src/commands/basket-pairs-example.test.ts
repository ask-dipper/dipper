import { expect, it } from "bun:test";
import { runSqlOver } from "../derived/run-sql.ts";
import { prepareSankey } from "@dipper/contracts";
import { basketPairsSql } from "./basket-pairs-example.ts";
it("filters actual customer journeys before counting a third-stage transition", async () => {
  const input = {
    name: "journeys",
    result: {
      columns: ["buyer", "first_color", "second_color", "third_color"].map((name) => ({
        name,
        title: name,
        type: "string" as const,
      })),
      truncated: false,
      rows: [
        { buyer: "Alice", first_color: "Blue", second_color: "Rust", third_color: "Green" },
        { buyer: "Ben", first_color: "Cream", second_color: "Rust", third_color: "Gold" },
      ],
    },
  };
  const result = await runSqlOver({
    tables: [input],
    sql: "SELECT 'Second' AS a, second_color AS b, 'Third' AS c, third_color AS d, count(distinct buyer) AS n FROM journeys WHERE first_color='Blue' AND second_color='Rust' GROUP BY ALL",
  });
  const chart = prepareSankey(
    {
      id: "path",
      dataset: "cohort",
      type: "sankey",
      stages: ["First", "Second", "Third"],
      source_stage: "a",
      source: "b",
      target_stage: "c",
      target: "d",
      value: "n",
      unit: "people",
    },
    {
      columns: result.columns,
      current: { rows: result.rows, truncated: result.truncated, dates: null },
      note: null,
      comparison: null,
    },
  );
  expect(chart).toEqual({ links: [{ stage: 1, source: "Rust", target: "Green", value: 1 }] });
});
it("counts distinct basket colors and respects the actual second order and window", async () => {
  const line = (
    buyer: string,
    order_id: string,
    color: string,
    product = "blanket",
    ordered_at = `2020-01-0${order_id}`,
  ) => ({ buyer, order_id, color, product, ordered_at });
  const rows = [
    line("A", "1", "Blue"),
    line("A", "1", "Blue"),
    line("A", "1", "Cream"),
    line("A", "2", "Blue"),
    line("A", "2", "Rust"),
    line("B", "1", "Red"),
    line("B", "2", "White", "sheet"),
    line("B", "3", "Purple"),
    line("C", "1", "Pink"),
    line("C", "2", "Blue", "blanket", "2021-01-01"),
  ];
  const { rows: pairs } = await runSqlOver({
    sql: basketPairsSql,
    tables: [
      {
        name: "order_lines",
        result: {
          columns: ["buyer", "order_id", "color", "product", "ordered_at"].map((name) => ({
            name,
            title: name,
            type: "string",
          })),
          rows,
          truncated: false,
        },
      },
    ],
  });
  expect(
    pairs
      .map((row) => [row["first_color"], row["next_color"], row["pair_count"]])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  ).toEqual([
    ["Blue", "Blue", 1],
    ["Blue", "Rust", 1],
    ["Cream", "Blue", 1],
    ["Cream", "Rust", 1],
    ["Pink", "No second order within 90 days", 1],
    ["Red", "No blanket color", 1],
  ]);
});
