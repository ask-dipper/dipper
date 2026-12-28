import { expect, test, vi } from "bun:test";
import { appendTo, columnReader, firstColumnReader, queryReader } from "./column-page.ts";
import * as native from "./native-reader.ts";
import type { QueryResult } from "./schema.ts";

test("one measure with two grouping columns can use the same reader on the first and later pages", () => {
  const measures = ["orders.count"];
  const dimensions = ["orders.channel", "orders.region"];
  const byMonth = { dimension: "orders.created", granularity: "month" } as const;
  expect(queryReader({ measures, dimensions })).toBeDefined();
  expect(
    firstColumnReader({ measures, dimensions: ["orders.channel"], timeDimensions: [byMonth] }),
  ).toBeDefined();
  expect(queryReader({ measures, dimensions, timeDimensions: [byMonth] })).toBeUndefined();
  expect(firstColumnReader({ dimensions })).toBeUndefined();
});

test("a dictionary preserves every label and declines an unchecked value or missing code", async () => {
  const columns: QueryResult["columns"] = [
    { name: "orders.region", title: "Region", type: "string" },
    { name: "orders.count", title: "Orders", type: "number" },
  ];
  const labels = { labels: JSON.stringify([null, "Québec 🧶"]), ids: new Uint16Array([1, 0, 1]) };
  const reader = vi.spyOn(native, "nativeReader").mockReturnValue({
    readHeader: () => undefined,
    renderCsv: () => undefined,
    readTable: () => ({
      annotation: "{}",
      count: 3,
      usedRollup: false,
      fields: [labels, new Float64Array([1, 2, 3])],
    }),
  });
  try {
    const bytes = Buffer.alloc(native.MIN_NATIVE_BYTES);
    const direct = columnReader(columns);
    const decoded = await direct?.read(bytes);
    if (!decoded) {
      throw new Error("The reader declined valid labels");
    }
    const rows: QueryResult["rows"] = [];
    appendTo(rows, decoded.page);
    expect(rows.map((row) => row["orders.region"])).toEqual(["Québec 🧶", null, "Québec 🧶"]);
    labels.ids[2] = 2;
    expect(await direct?.read(bytes)).toBeUndefined();
    labels.labels = "[null, 7, 8]";
    expect(await direct?.read(bytes)).toBeUndefined();
  } finally {
    reader.mockRestore();
  }
});

test("a Boolean column preserves false and null and leaves text casts to DuckDB", async () => {
  const columns: QueryResult["columns"] = [
    { name: "orders.gift", title: "Gift", type: "boolean" },
    { name: "orders.total", title: "Total", type: "number" },
  ];
  const fields = ["[false,null,true]", new Float64Array([20, 10, 5])];
  const reader = vi.spyOn(native, "nativeReader").mockReturnValue({
    readHeader: () => undefined,
    renderCsv: () => undefined,
    readTable: () => ({ annotation: "{}", count: 3, usedRollup: false, fields }),
  });
  try {
    const bytes = Buffer.alloc(native.MIN_NATIVE_BYTES);
    const direct = columnReader(columns);
    const decoded = await direct?.read(bytes);
    if (!decoded) {
      throw new Error("The reader declined a Boolean column");
    }
    const rows: QueryResult["rows"] = [];
    appendTo(rows, decoded.page);
    expect(rows).toEqual([
      { "orders.gift": false, "orders.total": 20 },
      { "orders.gift": null, "orders.total": 10 },
      { "orders.gift": true, "orders.total": 5 },
    ]);
    fields[0] = '["false",null,true]';
    expect((await direct?.read(bytes))?.page.rows).toEqual([
      { "orders.gift": "false", "orders.total": 20 },
      { "orders.gift": null, "orders.total": 10 },
      { "orders.gift": true, "orders.total": 5 },
    ]);
    fields[0] = "[1,null,false]";
    expect(await direct?.read(bytes)).toBeUndefined();
  } finally {
    reader.mockRestore();
  }
});
