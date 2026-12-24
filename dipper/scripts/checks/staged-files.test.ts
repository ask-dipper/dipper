import { expect, test } from "bun:test";
import { stagedProblems } from "./staged-files.ts";

test("rejects data files outside dipper/fixtures/", () => {
  const files = [
    "lake/orders.parquet",
    "fixtures/orders.csv",
    "warehouse.duckdb",
    "export.CSV",
    "notes.xlsx",
    "app.sqlite",
  ];
  expect(stagedProblems(files.map((path) => ({ path, bytes: 10 })))).toEqual(
    files.map(
      (path) => `${path} is a data file. Keep data out of git; test data goes in fixtures/.`,
    ),
  );
});

test("allows code, docs, and test data in dipper/fixtures/", () => {
  const files = [
    "packages/core/src/index.ts",
    "concept/data-stack.md",
    "dipper/fixtures/orders.csv",
  ];
  expect(stagedProblems(files.map((path) => ({ path, bytes: 10 })))).toEqual([]);
});

test("holds Dipper Connectors to the same rule, with its test data in its packages' fixtures", () => {
  const data = "connectors/packages/ingestion/tests/fixtures/seeds/countries.csv";
  const problems = stagedProblems([
    { path: data, bytes: 10 },
    { path: "connectors/packages/ingestion/orders.csv", bytes: 10 },
    { path: "connectors/packages/ingestion/uv.lock", bytes: 900 * 1024 },
    { path: "connectors/contract.json", bytes: 600 * 1024 },
    { path: data, bytes: 600 * 1024 },
  ]);
  expect(problems).toEqual([
    "connectors/packages/ingestion/orders.csv is a data file. Keep data out of git; test data goes in fixtures/.",
    "connectors/contract.json is 600 KB. The limit is 500 KB.",
    `${data} is 600 KB. The limit is 500 KB.`,
  ]);
});

test("rejects files over 500 KB, except lockfiles", () => {
  expect(
    stagedProblems([
      { path: "packages/core/src/big.ts", bytes: 600 * 1024 },
      { path: "packages/core/src/limit.ts", bytes: 500 * 1024 },
      { path: "dipper/pnpm-lock.yaml", bytes: 900 * 1024 },
    ]),
  ).toEqual(["packages/core/src/big.ts is 600 KB. The limit is 500 KB."]);
});
