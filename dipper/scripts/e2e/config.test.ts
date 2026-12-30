import { expect, test } from "bun:test";
import type { Config } from "@dipper/core";
import { isLocalRun } from "./config.ts";

const dataDir = "/tmp/dipper-e2e.abc";
const repoDir = `${dataDir}/client`;
const databaseUrl = `postgres://dipper:${"a1".repeat(32)}@127.0.0.1:49152/dipper`;
const run: Config = {
  dataDir,
  repoDir,
  sources: { contract: "/contract.json", settingsDir: `${dataDir}/sources`, repoDir },
  cube: { apiUrl: "http://127.0.0.1:49153/cubejs-api/v1", secret: "made-up" },
  warehouse: { kind: "ducklake" },
  dagsterUrl: "http://127.0.0.1:49154",
  databaseUrl,
};

test("the check runs with a database of its own", () => {
  expect(isLocalRun(run)).toBe(true);
});

test.each([
  undefined,
  // A password that isn't this run's: Acme's, or none, as a client's stack has it.
  "postgres://dipper:local-dev-only@127.0.0.1:5432/dipper",
  "postgres://dipper@127.0.0.1:5432/dipper",
  databaseUrl.replace("127.0.0.1", "db.example.com"),
  `${databaseUrl}?host=db.example.com`,
])("it refuses the database %s", (other) => {
  const { databaseUrl: _own, ...rest } = run;
  expect(isLocalRun(other === undefined ? rest : { ...rest, databaseUrl: other })).toBe(false);
});

test("the bucket path reads only, so it takes no database", () => {
  const { databaseUrl: _own, dagsterUrl: _dagster, ...bucket } = run;
  expect(isLocalRun(bucket, "bucket")).toBe(true);
  expect(isLocalRun({ ...bucket, databaseUrl }, "bucket")).toBe(false);
});
