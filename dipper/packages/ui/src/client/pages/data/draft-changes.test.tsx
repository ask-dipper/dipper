// What the Models layer says of a draft's check (concept/interface.md#drafts-in-the-app).
import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { DbtModelPreview } from "@dipper/core/browser";
import { CheckLine } from "./draft-changes.tsx";

type Check = NonNullable<DbtModelPreview["check"]>;
const MODEL = { node: "model.acme.fct_sales", status: "success" };

function said(check: Partial<Omit<Check, "run">>, status: Check["run"]["status"]): string[] {
  const preview: DbtModelPreview = {
    model: "fct_sales",
    changes: true,
    with: [],
    version: 2,
    files: [],
    readers: { models: [], cubes: [] },
    unflagged: [],
    check: {
      run: { id: "run-1", status },
      version: 2,
      current: true,
      problems: [],
      nodes: [],
      ...check,
    },
  };
  render(<CheckLine preview={preview} clock={undefined} />);
  return [...screen.queryAllByRole("paragraph"), ...screen.queryAllByRole("listitem")].map(
    ({ textContent }) => textContent,
  );
}

it("lists each broken rule once, and not again in the line above", () => {
  const message = "fct_sales: column total_amount: money must name its currency";
  const problems = [{ rule: "column_declarations", node: MODEL.node, message }];
  const reason = `1 model check failed: ${message}`;
  const [line, ...listed] = said({ step: "rules", reason, problems }, "failed");
  expect(line).not.toContain(message);
  expect(listed).toEqual([message]);
});

it("names each model and test that failed, without dbt's macros", () => {
  const nodes = [
    { ...MODEL, status: "error", message: "No column net. > in macro statement (x.sql)" },
    { node: "test.acme.unique_fct_sales_id.0a1b2c", status: "fail", failures: 3 },
    { node: "test.acme.not_null_fct_sales_id.0a1b2c", status: "skipped" },
  ];
  const [line, ...listed] = said({ step: "build", reason: "dbt build failed", nodes }, "failed");
  expect(line).not.toContain("dbt build failed");
  expect(listed).toEqual([
    "fct_sales: No column net.",
    "unique_fct_sales_id: 3 rows broke this test",
  ]);
});

it("gives the reason where the check found nothing to list", () => {
  expect(said({ step: "parse", reason: "No such source." }, "failed")).toEqual([
    "The check failed: No such source. Ask Dipper to fix it and check it again.",
  ]);
});

it("doesn't call a canceled check failed", () => {
  expect(said({}, "canceled")[0]).toStartWith("The check was canceled.");
});

it("counts a test that only warned as not passed, and says the tests without the rows", () => {
  const nodes = [
    MODEL,
    { node: "test.acme.a.1", status: "pass" },
    { node: "unit_test.acme.fct_sales.b", status: "pass" },
  ];
  expect(said({ nodes }, "succeeded")).toEqual(["The check passed. All 2 tests passed."]);
  const warned = [...nodes, { node: "test.acme.c.2", status: "warn", failures: 1 }];
  expect(said({ nodes: warned }, "succeeded").at(-1)).toBe(
    "The check passed. 2 of 3 tests passed.",
  );
});
