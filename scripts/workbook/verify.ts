// Offline proof for #351. Run with Node 24 from the repo root.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { BooleanNumber, type IWorkbookData } from "@univerjs/core";
import { measure } from "./measure.ts";
import { withPlan } from "./engine.ts";
import { edit, load, save, type Plan } from "./plan.ts";

const fixture = new URL("../../fixtures/workbooks/operating-plan.yaml", import.meta.url);
const change = {
  kind: "setNumber",
  expectedRevision: 1,
  sheetId: "forecast",
  cell: "B2",
  value: 0.1,
};

function synthetic(amount: number) {
  return (source: Plan["sheets"][0]["source"]) => {
    assert.deepEqual(source, {
      measure: "orders.order_value",
      date: "orders.ordered_at",
      from: "2026-12-01",
      through: "2026-12-31",
    });
    return amount;
  };
}

// The native snapshot contains both kinds of data that must stay out of the client file.
function verifySnapshot(snapshot: IWorkbookData, actual: number, quarter: number) {
  assert.equal(snapshot.sheets["actuals"]?.cellData?.[1]?.[1]?.v, actual);
  assert.equal(snapshot.sheets["forecast"]?.cellData?.[2]?.[4]?.v, quarter);
}

async function verify(plan: Plan, actual: number, quarter: number) {
  return withPlan(plan, synthetic(actual), async ({ book, sheet, actuals, recalculate }) => {
    assert.equal(
      book.getDefinedName("forecast_revenue")?.getFormulaOrRefString(),
      "'Forecast'!$B$3:$D$3",
    );
    assert.equal(sheet.getRange("B3").getFormula(), "=ROUND(Actuals!B2*(1+B2),2)");
    assert.equal(sheet.getRange("B2").getCellStyleData()?.n?.pattern, "0%");
    const style = sheet.getRange("E3").getCellStyleData();
    assert.equal(style?.bl, BooleanNumber.TRUE);
    assert.equal(style.n?.pattern, "$#,##0.00");
    assert.equal(actuals.getWorksheetPermission().canEditCell(1, 1), false);
    actuals.getRange("B2").setValue(-1);
    assert.equal(actuals.getRange("B2").getValue(), actual);
    const result = sheet.getRange("E3");
    const before = result.getValue();
    assert.equal(before, quarter);
    verifySnapshot(book.save(), actual, quarter);
    if (plan.revision !== change.expectedRevision) {
      return { plan, before, after: before };
    }

    const next = edit(plan, change);
    await recalculate(() => {
      sheet.getRange(change.cell).setValue(change.value);
    });
    assert.deepEqual(sheet.getRange("B3:E3").getValues(), [[110000, 114400, 121264, 345664]]);
    assert.throws(() => edit(next, change), /revision/);
    const after = result.getValue();
    assert.equal(after, 345664);
    return { plan: next, before, after };
  });
}

async function checkFormulas(plan: Plan) {
  const good = {
    A4: '=SUMIFS(B3:D3,B2:D2,">0.04")',
    A5: "=XLOOKUP(C2,B2:D2,B3:D3)",
    A6: "=INDEX(B3:D3,1,MATCH(C2,B2:D2,0))",
    A7: "=IFERROR(1/0,42)",
    A8: "=LET(rate,B2,rate*100)",
  };
  await withPlan(plan, synthetic(100000), async ({ sheet, recalculate }) => {
    await recalculate(() => {
      sheet.getRange("A4:A8").setValues(Object.values(good).map((f) => [{ f }]));
    });
    assert.deepEqual(sheet.getRange("A4:A8").getValues(), [
      [220752],
      [109200],
      [109200],
      [42],
      [5],
    ]);
  });
  for (const [formula, expected] of [
    ['=QUERY(B3:D3,"select *")', /#NAME\?/],
    ["=Missing!A1", /#NAME\?/],
    ["=1/0", /#DIV\/0!/],
    ["=B3+", /#VALUE!/],
    ["=E3", /Circular reference/],
  ] satisfies [string, RegExp][]) {
    const invalid = structuredClone(plan);
    invalid.sheets[1].cells["E3"] = { formula };
    await assert.rejects(
      withPlan(invalid, synthetic(100000), () => assert.fail("Accepted bad output")),
      expected,
    );
  }
  await assert.rejects(
    withPlan(
      plan,
      () => Number.NaN,
      () => assert.fail("Opened missing source"),
    ),
    /Unavailable/,
  );
}

async function run() {
  assert.equal("document" in globalThis, false);
  if (process.argv[2] === "--reopen") {
    const saved = load(readFileSync(0, "utf8"));
    assert.equal(saved.revision, 2);
    const reopened = await verify(saved, 100000, 345664);
    const fresh = await verify(saved, 200000, 691328);
    console.log(
      `Reopened: ${String(reopened.before)}. With a fresh source: ${String(fresh.before)}.`,
    );
    return;
  }
  const plan = load(readFileSync(fixture, "utf8"));
  if (process.argv[2] === "--rows") {
    await measure(plan, Number(process.argv[3]));
    return;
  }
  const changed = await verify(plan, 100000, 329952);
  const text = save(changed.plan);
  assert.deepEqual(load(text), changed.plan);
  assert.doesNotMatch(text, /100000|329952|345664|121264/);
  const replay = execFileSync(process.execPath, [import.meta.filename, "--reopen"], {
    encoding: "utf8",
    input: text,
    timeout: 20000,
  });
  await checkFormulas(plan);
  console.log(`Q1 revenue: ${String(changed.before)} → ${String(changed.after)}. ${replay.trim()}`);
}
await run();
