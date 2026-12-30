// Tests for warehouse.export: who may save a query of the warehouse, and what its file holds.
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { downloadWarehouse, runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";
import { downloadLimits } from "../cube/download.ts";
import { openAllRows } from "../warehouse/all-rows.ts";

const SQL = 'select status, note from "lake"."raw"."refunds"';
const EXPORT = ["n", "row", "whole"].map((name) => `dipper_warehouse_export.dipper_${name}`);
const QUERY = ["n", "row"].map((name) => `dipper_warehouse_query.dipper_${name}`);

const fake = salesCube();
let repo: DraftsRepo;
let cubeDrafts: string;

/** Li, an editor holding these scopes. */
function li(...scopes: string[]): Context {
  const context = repo.as("li@acme.com");
  return { ...context, cubeDrafts, person: { ...context.person, role: "editor", scopes } };
}

/** Cube's answer with these rows, numbered from `from`, and what every page says of the whole. */
function warehouseReturns(
  rows: readonly object[],
  { members = EXPORT, from = 1, whole = "one", total = rows.length } = {},
) {
  const dimensions = Object.fromEntries(
    members.map((name) => [name, { type: "string", title: name }] as const),
  );
  fake.replies.push({
    annotation: { measures: {}, dimensions, timeDimensions: {} },
    data: rows.map((row, i) => {
      const values: unknown[] = [i + from, JSON.stringify(row), whole];
      return Object.fromEntries<unknown>(members.map((name, at) => [name, values[at]]));
    }),
    total,
  });
}

const save = async (context: Context, more: object = {}) =>
  runCommand("warehouse.export", { sql: SQL, ...more }, context);

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-warehouse-export-"));
  fake.draftMembers.set(
    "everyone",
    [...EXPORT, ...QUERY].map((name) => ({ name, kind: "dimension", type: "string" })),
  );
});

it("saves the rows under the query's column names, with long text whole", async () => {
  const note = "Says it arrived late. ".repeat(100);
  warehouseReturns([
    { status: "late", note, day: "2026-11-02", tags: ["a", "b"], net_total: 1.5 },
    { status: "=1+1", note: null, day: null, tags: null, net_total: null },
  ]);
  expect(await save(li("warehouse"))).toMatchObject({
    ok: true,
    result: {
      filename: "warehouse-query.csv",
      csv: `status,note,day,tags,net_total\r\nlate,${note},2026-11-02,"[""a"",""b""]",1.5\r\n'=1+1,,,,\r\n`,
    },
  });
});

it("still cuts long text in the rows an AI model reads", async () => {
  warehouseReturns([{ note: "x".repeat(500) }], { members: QUERY });
  expect(await runCommand("warehouse.query", { sql: SQL }, li("warehouse"))).toMatchObject({
    ok: true,
    result: { rows: [{ note: `${"x".repeat(200)}…` }] },
  });
});

it("refuses a query with more rows than a file holds, and gives none of them", async () => {
  warehouseReturns(
    Array.from({ length: 50_000 }, (_, i) => ({ i })),
    { total: 1_000_001 },
  );
  expect(await save(li("warehouse"))).toMatchObject({
    ok: false,
    error: {
      code: "over_limit",
      message: matching(/more than the usual 1,000,000 rows.*pastLimit/),
    },
  });
  expect(await readdir(cubeDrafts)).toEqual([]);
});

it("reads past the usual rows once whoever asks accepts that", async () => {
  const page = Array.from({ length: 50_000 }, (_, i) => ({ i }));
  warehouseReturns(page, { total: 1_000_001 });
  const saved = await save(li("warehouse"), { pastLimit: true });
  // It went on to the second page, which this Cube has no reply for.
  expect(fake.queries).toHaveLength(2);
  expect(saved).not.toMatchObject({ error: { code: "over_limit" } });
});

async function twoPages(second: string) {
  warehouseReturns([{ i: 1 }, { i: 2 }], { total: 3 });
  warehouseReturns([{ i: 3 }], { from: 3, whole: second });
  const { pages, close } = await openAllRows(li("warehouse"), SQL, downloadLimits(false), 2);
  const rows: unknown[] = [];
  try {
    for await (const page of pages) {
      rows.push(...page);
    }
  } finally {
    await close();
  }
  return rows;
}

it("reads page after page of one result", async () => {
  expect(await twoPages("one")).toEqual([{ i: 1 }, { i: 2 }, { i: 3 }]);
});

it("fails when a page is of a result that changed since the first", async () => {
  let failure: unknown;
  try {
    await twoPages("another");
  } catch (error) {
    failure = error;
  }
  expect(failure).toMatchObject({ code: "conflict", message: matching(/rows changed/) });
});

it("fails when the rows run out before the first page's count", async () => {
  // Cube answers a page past the end of a shorter result with no rows, so nothing on it differs.
  warehouseReturns([{ i: 1 }, { i: 2 }], { total: 3 });
  warehouseReturns([], { total: 0 });
  const { pages, close } = await openAllRows(li("warehouse"), SQL, downloadLimits(false), 2);
  const rows: unknown[] = [];
  let failure: unknown;
  try {
    for await (const page of pages) {
      rows.push(...page);
    }
  } catch (error) {
    failure = error;
  } finally {
    await close();
  }
  expect(rows).toHaveLength(2);
  expect(failure).toMatchObject({ code: "conflict", message: matching(/rows changed/) });
});

it("streams, and keeps its draft only until the file is delivered", async () => {
  warehouseReturns([{ i: 1 }]);
  const opened = await downloadWarehouse({ sql: SQL }, li("warehouse"), "response");
  if (!opened.ok) {
    throw new Error(opened.error.message);
  }
  expect(await readdir(cubeDrafts)).toHaveLength(1);
  let csv = "";
  for await (const piece of opened.download.pieces) {
    csv += piece;
  }
  await opened.download.finish(true);
  expect(csv).toBe("i\r\n1\r\n");
  expect(await readdir(cubeDrafts)).toEqual([]);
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
