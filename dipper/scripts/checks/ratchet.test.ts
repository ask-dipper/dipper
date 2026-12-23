import { expect, test } from "bun:test";
import { tightened } from "./ratchet.ts";

test("tightening lowers an allowance and drops an unused one, but never raises or adds one", () => {
  const counts = new Map([
    ["lower.ts", 1],
    ["higher.ts", 5],
    ["new.ts", 1],
  ]);
  const allowances = { "lower.ts": 3, "higher.ts": 2, "gone.ts": 1 };
  expect(tightened(counts, allowances)).toEqual({ "lower.ts": 1, "higher.ts": 2 });
});
