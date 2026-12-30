// Tests for warehouse.export: who may save a query of the warehouse, and what its file holds.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { ROW_LIMIT } from "../cube/schema.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const SQL = 'select status, note from "lake"."raw"."refunds"';
const [N, ROW] = ["dipper_warehouse_query.dipper_n", "dipper_warehouse_query.dipper_row"];

const fake = salesCube();
let repo: DraftsRepo;
let cubeDrafts: string;

/** Li, an editor holding these scopes. */
function li(...scopes: string[]): Context {
  const context = repo.as("li@acme.com");
  return { ...context, cubeDrafts, person: { ...context.person, role: "editor", scopes } };
}

function warehouseReturns(rows: readonly object[]) {
  fake.replies.push({
    annotation: {
      measures: {},
      dimensions: { [N]: { type: "number", title: "n" }, [ROW]: { type: "string", title: "row" } },
      timeDimensions: {},
    },
    data: rows.map((row, i) => ({ [N]: i + 1, [ROW]: JSON.stringify(row) })),
  });
}

const save = async (context: Context) => runCommand("warehouse.export", { sql: SQL }, context);

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-warehouse-export-"));
  fake.draftMembers.set("everyone", [
    { name: N, kind: "dimension", type: "number" },
    { name: ROW, kind: "dimension", type: "string" },
  ]);
});

it("saves the rows under the query's column names, with long text whole", async () => {
  const note = "Says it arrived late. ".repeat(100);
  warehouseReturns([
    { status: "late", note, day: "2026-11-02", tags: ["a", "b"], total: 1.5 },
    { status: "=1+1", note: null, day: null, tags: null, total: null },
  ]);
  expect(await save(li("warehouse"))).toMatchObject({
    ok: true,
    result: {
      filename: "warehouse-query.csv",
      csv: `status,note,day,tags,total\r\nlate,${note},2026-11-02,"[""a"",""b""]",1.5\r\n'=1+1,,,,\r\n`,
    },
  });
});

it("still cuts long text in the rows an AI model reads", async () => {
  warehouseReturns([{ note: "x".repeat(500) }]);
  expect(await runCommand("warehouse.query", { sql: SQL }, li("warehouse"))).toMatchObject({
    ok: true,
    result: { rows: [{ note: `${"x".repeat(200)}…` }] },
  });
});

it("refuses a query with more rows than a file holds, and gives none of them", async () => {
  warehouseReturns(Array.from({ length: ROW_LIMIT + 1 }, (_, i) => ({ i })));
  expect(await save(li("warehouse"))).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: matching(/more than 10,000 rows/) },
  });
});

it("gives an empty file for a query with no rows", async () => {
  warehouseReturns([]);
  expect(await save(li("warehouse"))).toMatchObject({ ok: true, result: { csv: "" } });
});

it("runs only for people who may query the warehouse, and only when it can be recorded", async () => {
  const asked = fake.queries.length;
  expect(await save(li("pii"))).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await save({ ...li("warehouse"), audit: undefined })).toMatchObject({
    ok: false,
    error: { code: "not_set_up", message: matching(/needs the audit log/) },
  });
  expect(fake.queries).toHaveLength(asked);
});
