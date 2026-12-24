// What a read worker refuses, so the main thread runs the command instead. The mark holds for the
// whole thread, so these checks keep a file, and a thread, to themselves.
import { beforeAll, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { contextIn, fixtureRepo } from "./commands/client-repo.ts";
import { openDuckDB } from "./db/duckdb.ts";
import { runDerived } from "./apps/derived-run.ts";
import { warehouse } from "./apps/workbook/warehouse/results.ts";
import { createGate } from "./gate.ts";
import { markReadWorker, NeedsMain } from "./main-thread.ts";
import { runCommand } from "./registry.ts";

beforeAll(() => {
  markReadWorker();
});

it("never opens DuckDB", async () => {
  using resources = new DisposableStack();
  expect(await rejectionOf(openDuckDB(resources, ":memory:", {}))).toBeInstanceOf(NeedsMain);
});

it("never takes a turn that counts for the whole process", async () => {
  const sizes = { slots: 1, perOwner: 1, waitingPerOwner: 1, waiting: 1 };
  const limits = { name: "browsers", ...sizes, waitMs: 1000 };
  let ran = 0;
  const work = async () => Promise.resolve((ran += 1));
  const onMain = createGate({ ...limits, onMain: true });
  expect(await rejectionOf(onMain.run("sam@acme.com", undefined, work))).toBeInstanceOf(NeedsMain);
  expect(ran).toBe(0);
  expect(await createGate(limits).run("sam@acme.com", undefined, work)).toBe(1);
});

it("hands back a query with SQL before it asks Cube for anything", async () => {
  // No Cube answers here, so a read of it would fail another way.
  const cube = { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" };
  const context = contextIn(await fixtureRepo(), "sam@acme.com", cube);
  const query = { measures: ["orders.count"], sql: "SELECT 1" };
  expect(await rejectionOf(runCommand("query.run", query, context))).toBeInstanceOf(NeedsMain);
});

it("hands back a derived dataset before it runs the datasets it reads", async () => {
  let ran = 0;
  const count = async () => {
    ran += 1;
    return Promise.reject(new Error("Nothing runs."));
  };
  const failed = runDerived({
    app: { id: "sales", title: "Sales", layout: [] },
    name: "total",
    dataset: { source: "derived", sql: "SELECT 1 FROM orders" },
    values: {},
    upstream: count,
    runSql: count,
  });
  expect(await rejectionOf(failed)).toBeInstanceOf(NeedsMain);
  expect(ran).toBe(0);
});

it("hands back a spreadsheet's warehouse tab, whose last refresh only the main thread knows", async () => {
  // No Cube answers here, so asking it whether the person may see the rows would fail another way.
  const cube = { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" };
  const context = contextIn(await fixtureRepo(), "sam@acme.com", cube);
  const opened = warehouse(context, "plan", {
    ...{ id: "rows", name: "Rows", kind: "warehouse", cells: {} },
    source: { layout: "flat", dataset: { measures: ["orders.count"] } },
    placement: { preview: "", refreshedAt: "2026-12-01T00:00:00.000Z", rows: [], columns: [] },
  });
  expect(await rejectionOf(opened)).toBeInstanceOf(NeedsMain);
});
