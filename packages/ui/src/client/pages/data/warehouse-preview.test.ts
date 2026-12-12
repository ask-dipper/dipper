import { describe, expect, it } from "bun:test";
import { cellOf, columnsOf } from "./rows-view.tsx";
import { kindOfWarehouseType } from "./type-icon.tsx";

describe("warehouse previews", () => {
  it("keeps a table's columns in the warehouse's order", () => {
    expect(columnsOf({ id: "NUMBER", email: "TEXT" })).toEqual([
      { name: "id", type: "NUMBER" },
      { name: "email", type: "TEXT" },
    ]);
  });

  it("shows an empty value as a dash and a nested one as JSON", () => {
    expect([null, undefined, "", "web", 0, { a: 1 }].map(cellOf)).toEqual([
      "–",
      "–",
      "–",
      "web",
      "0",
      '{"a":1}',
    ]);
  });

  it("reads a warehouse type as a number, a time, a yes or no, or text", () => {
    expect(
      ["BIGINT", "decimal(18,2)", "timestamp_tz", "date", "boolean", "varchar", undefined].map(
        kindOfWarehouseType,
      ),
    ).toEqual(["number", "number", "time", "time", "boolean", "string", "string"]);
  });
});
