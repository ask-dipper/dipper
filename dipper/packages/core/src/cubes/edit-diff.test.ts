// The cube editor reads the full YAML, including properties Dipper doesn't interpret.
import { expect, test } from "bun:test";
import { failure } from "../test/command-error.ts";
import { changesOf, compareCubes, sideOf } from "./edit-diff.ts";

const file = "model/cubes/orders.yml";
const read = (text: string) => sideOf(file, text, "orders");

test("reports the first reason the file can't be edited", async () => {
  for (const [text, code, words] of [
    ["{{ template", "invalid_file", "uses Jinja"],
    ["cubes: [", "invalid_input", "wouldn't read as cubes"],
    ["cubes: [false]", "invalid_input", "wouldn't read as cubes"],
    ["cubes: [{ name: orders, dimensions: [false] }]", "invalid_file", "has problems"],
    ["cubes: [{ name: sales }]", "invalid_input", "must hold the cube orders once"],
    [
      "cubes: [{ name: orders }, { name: orders }]",
      "invalid_input",
      "must hold the cube orders once",
    ],
  ] as const) {
    const error = await failure(Promise.resolve().then(() => read(text).drafted()));
    expect(error.code).toBe(code);
    expect(error.message).toContain(words);
  }
});

test("keeps unknown fields in both the member and the rest of the file", () => {
  const text = `cubes:
  - name: products
  - name: orders
    data_source: store
    measures: [{ name: sales, extra: { sql: price } }]
  - name: customers
views: [{ name: selected }]
note: keep
`;
  const side = read(text);
  const before = side.drafted();
  const after = read(text.replace("store", "web").replace("price", "amount")).drafted();
  expect(side.rest).toEqual({
    cubes: [{ name: "products" }, { name: "customers" }],
    views: [{ name: "selected" }],
    note: "keep",
  });
  const pair = compareCubes(before, after);
  expect(pair.diffs[0]?.recalculated).toEqual(["sales"]);
  expect(changesOf(pair)).toEqual([
    "Changes the metric sales.",
    "Changes the cube's own data_source.",
  ]);
});
