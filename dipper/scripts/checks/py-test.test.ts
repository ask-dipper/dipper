import { expect, test } from "bun:test";
import { needsPythonTests } from "./py-test.ts";

test("a change to TypeScript, docs, or the client's apps leaves the Python tests out", () => {
  const changed = [
    "packages/core/src/commands/app-list.ts",
    "packages/ui/src/client/pages/apps.tsx",
    "fixtures/client/apps/weekly-sales/app.yaml",
    "concept/apps.md",
    "package.json",
  ];
  expect(needsPythonTests(changed)).toBe(false);
});

test.each([
  "packages/data-core/src/dipper_data_core/functions/stats/anomaly.py",
  "fixtures/client/transform/models/marts/shopify_sales/fct_sales.sql",
  "fixtures/client/transform/dbt_project.yml",
  "fixtures/client/generator/staging-contract.json",
  "conftest.py",
  "pyproject.toml",
  "uv.lock",
  "scripts/checks/py-test.ts",
])("a change to %s runs the Python tests", (path) => {
  expect(needsPythonTests(["packages/core/src/version.ts", path])).toBe(true);
});

test("with nothing changed, as on main on a laptop, the Python tests are left out", () => {
  expect(needsPythonTests([])).toBe(false);
});

test("without main to compare with, the Python tests run", () => {
  expect(needsPythonTests(undefined)).toBe(true);
});
