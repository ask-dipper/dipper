import type { Workbook } from "@dipper/contracts";
import { expect, test } from "bun:test";
import { calculate } from "./calculate.ts";

/** A plan with a named range, whose last cells hold these formulas. */
function plan(formulas: readonly string[]): Workbook {
  return {
    version: 1,
    revision: 1,
    sheets: [
      { kind: "sheet", id: "actuals", name: "Actuals", cells: { B2: { value: 100000 } } },
      {
        kind: "sheet",
        id: "forecast",
        name: "Forecast",
        cells: {
          B2: { value: 0.05 },
          C2: { value: 0.04 },
          D2: { value: 0.06 },
          B3: { formula: "=ROUND(Actuals!B2*(1+B2),2)" },
          C3: { formula: "=ROUND(B3*(1+C2),2)" },
          D3: { formula: "=ROUND(C3*(1+D2),2)" },
          ...Object.fromEntries(
            formulas.map((formula, index) => [`A${String(index + 4)}`, { formula }]),
          ),
        },
      },
    ],
    ranges: [
      {
        id: "sum",
        name: "forecast_revenue",
        sheetId: "forecast",
        range: "B3:D3",
        protected: false,
      },
    ],
  };
}

test("calculates the formulas people use across sheets and named ranges", async () => {
  const { values, errors } = await calculate(
    plan([
      "=SUM(forecast_revenue)",
      '=SUMIFS(B3:D3,B2:D2,">0.04")',
      "=XLOOKUP(C2,B2:D2,B3:D3)",
      "=INDEX(B3:D3,1,MATCH(C2,B2:D2,0))",
      "=IFERROR(1/0,42)",
      "=LET(rate,B2,rate*100)",
    ]),
  );
  expect(errors).toEqual([]);
  expect(values["forecast"]).toEqual({
    B3: 105000,
    C3: 109200,
    D3: 115752,
    A4: 329952,
    A5: 220752,
    A6: 109200,
    A7: 109200,
    A8: 42,
    A9: 5,
  });
}, 20_000);

test("names the cell and the fault of each formula it can't calculate", async () => {
  const { errors } = await calculate(
    plan(['=QUERY(B3:D3,"select *")', "=Missing!A1", "=1/0", "=B3+"]),
  );
  expect(errors.toSorted()).toEqual([
    "Forecast!A4 #NAME?",
    "Forecast!A5 #NAME?",
    "Forecast!A6 #DIV/0!",
    "Forecast!A7 #VALUE!",
  ]);
}, 20_000);

test("refuses a formula that refers to itself", async () => {
  const error = await calculate(plan(["=A4"])).catch((thrown: unknown) => thrown);
  expect(String(error)).toContain("Circular reference");
}, 20_000);
