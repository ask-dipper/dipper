import { expect, it } from "bun:test";
import { execFileSync } from "node:child_process";

it("runs the operating plan in Node without an editor or DOM", () => {
  const result = execFileSync("node", ["scripts/workbook/verify.ts"], {
    encoding: "utf8",
    timeout: 20000,
  });
  expect(result).toContain("329952 → 345664");
  expect(result).toContain("fresh source: 691328");
}, 25000);
