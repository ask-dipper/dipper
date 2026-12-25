import { describe, expect, it } from "bun:test";
import { warehouseTable } from "./warehouse-table.ts";

describe("warehouseTable", () => {
  it("reads each column's type from its values, whatever is missing", () => {
    expect(
      warehouseTable([
        {
          id: 1,
          day: "2026-11-02",
          at: "2026-11-02T09:30:00.5",
          paid: true,
          tags: ["a"],
          none: null,
        },
        { id: null, day: null, at: "2026-11-03 00:00:00", paid: false, tags: null, none: null },
      ]),
    ).toEqual({
      columns: [
        { name: "id", title: "Id", type: "number" },
        { name: "day", title: "Day", type: "time" },
        { name: "at", title: "At", type: "time" },
        { name: "paid", title: "Paid", type: "boolean" },
        { name: "tags", title: "Tags", type: "string" },
        { name: "none", title: "None", type: "string" },
      ],
      rows: [
        {
          id: 1,
          day: "2026-11-02T00:00:00.000",
          at: "2026-11-02T09:30:00.500",
          paid: true,
          tags: '["a"]',
          none: null,
        },
        { id: null, day: null, at: "2026-11-03T00:00:00.000", paid: false, tags: null, none: null },
      ],
    });
  });

  it("keeps mixed columns, and times with a zone, as text", () => {
    const { columns, rows } = warehouseTable([
      { id: 7, at: "2026-11-02 09:30:00+00" },
      { id: "12345678901234567890", at: "2026-11-03 09:30:00+00" },
    ]);
    expect(columns.map(({ type }) => type)).toEqual(["string", "string"]);
    expect(rows[0]).toEqual({ id: "7", at: "2026-11-02 09:30:00+00" });
  });

  it("has no columns when there are no rows", () => {
    expect(warehouseTable([])).toEqual({ columns: [], rows: [] });
  });
});
