// One fresh process per size. Measure calculation independently of YAML, rendering and the network.
import assert from "node:assert/strict";
import { withPlan } from "./engine.ts";
import type { Plan } from "./plan.ts";

export async function measure(plan: Plan, rows: number): Promise<void> {
  if (!Number.isInteger(rows) || rows < 1 || rows > 50000) {
    throw new Error("Choose 1 to 50000 formula rows");
  }
  const sheet = plan.sheets[1];
  sheet.cells = { B2: { value: 0.05 }, C2: { formula: "=SUM(forecast_revenue)" } };
  for (let i = 1; i <= rows; i++) {
    sheet.cells[`A${String(i)}`] = { formula: "=ROUND(Actuals!B2*(1+$B$2),2)" };
  }
  plan.output.range = `A1:A${String(rows)}`;
  const start = performance.now();
  await withPlan(
    plan,
    () => 100000,
    async ({ sheet: model, recalculate }) => {
      const total = model.getRange("C2");
      assert.equal(total.getValue(), 105000 * rows);
      const initial = performance.now();
      await recalculate(() => {
        model.getRange("B2").setValue(0.1);
      });
      assert.equal(total.getValue(), 110000 * rows);
      const end = performance.now();
      console.log(
        JSON.stringify({
          rows,
          openMs: Math.round(initial - start),
          editMs: Math.round(end - initial),
          peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
        }),
      );
    },
  );
}
