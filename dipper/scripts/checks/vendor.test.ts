import { describe, expect, test } from "bun:test";
import { compareVendor, scanVendorFiles, tightenBudgets } from "./vendor.ts";

describe("scanVendorFiles and compareVendor", () => {
  test("fails when a new vendor library or extra lines exceed the budget", () => {
    const scan = scanVendorFiles(
      ["packages/ui/src/vendor/bklit/chart.tsx", "packages/ui/src/vendor/bklit/README.md"],
      () => "a\nb\n",
    );
    expect(compareVendor(scan, {})).toEqual<unknown>([
      expect.stringContaining(
        "packages/ui/src/vendor/bklit/ has 1 files (2 lines), but vendor-budget.json allows 0 files (0 lines).",
      ),
    ]);
  });

  test("fails when usage drops below budget and asks to ratchet down", () => {
    const scan = scanVendorFiles(
      ["packages/ui/src/vendor/shadcn/button.tsx", "packages/ui/src/vendor/shadcn/README.md"],
      () => "a\n",
    );
    expect(compareVendor(scan, { shadcn: { files: 2, lines: 10 } })).toEqual<unknown>([
      expect.stringContaining("Run `pnpm fix` to ratchet vendor-budget.json down."),
    ]);
  });
});

describe("tightenBudgets", () => {
  test("lowers budgets to actual usage and removes empty libraries without ever raising", () => {
    const usage = new Map([
      ["shadcn", { files: 10, lines: 800 }],
      ["extra", { files: 5, lines: 500 }],
    ]);
    const tightened = tightenBudgets(usage, {
      shadcn: { files: 13, lines: 1087 },
      removed: { files: 2, lines: 50 },
    });
    expect(tightened).toEqual({ shadcn: { files: 10, lines: 800 } });
  });
});
