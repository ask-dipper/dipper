import { describe, expect, test } from "bun:test";
import { compareVendor, countLines, scanVendorFiles, tightenBudgets } from "./vendor.ts";

describe("countLines", () => {
  test("counts newline-terminated lines like wc -l", () => {
    expect(countLines("")).toBe(0);
    expect(countLines("a\nb\n")).toBe(2);
    expect(countLines("a\nb")).toBe(2);
  });
});

describe("scanVendorFiles and compareVendor", () => {
  test("passes when every vendor folder has a README and matches its budget", () => {
    const texts: Record<string, string> = {
      "packages/ui/src/vendor/shadcn/button.tsx": "line1\nline2\nline3\n",
      "packages/ui/src/vendor/shadcn/README.md": "# shadcn\n",
    };
    const scan = scanVendorFiles(Object.keys(texts), (f) => texts[f] ?? "");
    expect(compareVendor(scan, { shadcn: { files: 1, lines: 3 } })).toEqual([]);
  });

  test("fails on loose files directly under vendor/", () => {
    const scan = scanVendorFiles(["packages/ui/src/vendor/orphan.ts"], () => "x\n");
    expect(compareVendor(scan, {})).toEqual([
      "packages/ui/src/vendor/orphan.ts must live inside a named subfolder under packages/ui/src/vendor/.",
    ]);
  });

  test("fails when a vendor folder is missing a README.md", () => {
    const scan = scanVendorFiles(["packages/ui/src/vendor/shadcn/button.tsx"], () => "a\n");
    expect(compareVendor(scan, { shadcn: { files: 1, lines: 1 } })).toEqual([
      "packages/ui/src/vendor/shadcn/ needs a README.md explaining what was copied and what changed.",
    ]);
  });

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
