import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { edit, load, save } from "./plan.ts";

const text = readFileSync(
  new URL("../../fixtures/workbooks/operating-plan.yaml", import.meta.url),
  "utf8",
);
const change = {
  kind: "setNumber",
  expectedRevision: 1,
  sheetId: "forecast",
  cell: "B2",
  value: 0.1,
};

describe("client-owned workbook proof", () => {
  it("round-trips authored fields and advances only the edited revision", () => {
    const plan = load(text);
    const updated = edit(plan, change);
    expect(save(plan)).toBe(text);
    expect(save(updated)).toBe(
      text.replace("revision: 1", "revision: 2").replace("value: 0.05", "value: 0.1"),
    );
    expect(load(save(updated))).toEqual(updated);
    expect(updated.revision).toBe(2);
    expect(updated.sheets[1].cells["B2"]).toEqual({ value: 0.1, format: "0%" });
    expect(plan).toEqual(load(text));
    expect(() => edit(updated, change)).toThrow("revision");
  });
  it("refuses source writes, invalid targets, formulas and untyped inputs", () => {
    const plan = load(text);
    for (const invalid of [
      { sheetId: "actuals" },
      { sheetId: "other" },
      { cell: "B3" },
      { cell: "B2:B3" },
      { cell: "A8" },
      { value: "=1" },
      { value: Infinity },
      { value: NaN },
      { chat: "history" },
    ]) {
      expect(() => edit(plan, { ...change, ...invalid })).toThrow();
    }
  });
  it("keeps sheet IDs and names unambiguous and binds the output to the editable sheet", () => {
    expect(() => load(text.replace("id: forecast", "id: actuals"))).toThrow("identity");
    expect(() => load(text.replace("name: Forecast", "name: ACTUALS"))).toThrow("identity");
    expect(() => load(text.replace("sheetId: forecast", "sheetId: actuals"))).toThrow("identity");
  });

  it("rejects unknown versions, runtime results and chat history", () => {
    const plan = load(text);
    const [source, sheet] = plan.sheets;
    expect(() => load(text.replace("version: 1", "version: 9"))).toThrow();
    expect(() => load(`${text}chat: history\n`)).toThrow();
    const populated = { ...source, cells: { B2: { value: 100000 } } };
    expect(() => save({ ...plan, sheets: [populated, sheet] })).toThrow();
    const cached = { formula: "=Actuals!B2", value: 100000 };
    expect(() =>
      save({ ...plan, sheets: [source, { ...sheet, cells: { B3: cached } }] }),
    ).toThrow();
  });
});
