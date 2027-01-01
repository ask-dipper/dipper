// What a read worker refuses, so the main thread runs the command instead. The mark holds for the
// whole thread, so these checks keep a file, and a thread, to themselves.
import { beforeAll, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { openDuckDB } from "./db/duckdb.ts";
import { runDerived } from "./apps/derived-run.ts";
import { markReadWorker, NeedsMain } from "./main-thread.ts";

beforeAll(() => {
  markReadWorker();
});

it("never opens DuckDB", async () => {
  using resources = new DisposableStack();
  expect(await rejectionOf(openDuckDB(resources, ":memory:", {}))).toBeInstanceOf(NeedsMain);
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
    values: {},
    upstream: count,
    calculate: count,
  });
  expect(await rejectionOf(failed)).toBeInstanceOf(NeedsMain);
  expect(ran).toBe(0);
});
