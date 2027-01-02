// app.workbook.edit's importCsv: a CSV's text becomes an ordinary editable tab.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Workbook, WorkbookSaved } from "@dipper/contracts";
import { beforeEach, describe, expect, it, setDefaultTimeout, test } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { matching } from "../test/matching.ts";

// A calculation loads the whole engine, which takes a second on an idle machine.
setDefaultTimeout(30_000);

const fake = salesCube();
let repo: DraftsRepo;

const Plan = Type.Object({ workbook: Workbook });

async function publishedPlan() {
  const text = await readFile(join(repo.repoDir, "apps", "plan", "app.yaml"), "utf8");
  return Value.Parse(Plan, parse(text)).workbook;
}

const importCsv = async (csv: string) =>
  repo.run("li@acme.com", "app.workbook.edit", {
    app: "plan",
    revision: 1,
    ops: [{ op: "importCsv", sheetId: "regions", name: "Regions", csv }],
  });

describe("importCsv", () => {
  beforeEach(async () => {
    repo = await draftsRepo(fake.cube);
    await repo.run("li@acme.com", "app.create", {
      kind: "spreadsheet",
      app: "plan",
      title: "Plan",
    });
  });

  it("adds a tab with each column typed, which undo takes away", async () => {
    const saved = await importCsv("id,share,target\n007,5%,1200\n019,6.2%,900\n");
    expect(saved).toMatchObject({
      ok: true,
      result: {
        revision: 2,
        undo: [
          { op: "setCells", sheetId: "regions" },
          { op: "removeSheet", sheetId: "regions" },
        ],
      },
    });
    const read = { app: "plan", sheetId: "regions", range: "A2:C2", revision: 2 };
    expect(await repo.run("li@acme.com", "app.workbook.read", read)).toMatchObject({
      ok: true,
      result: { cells: [{ result: "007" }, { result: 0.05 }, { result: 1200 }] },
    });
  });

  it("refuses an uneven row, and keeps the spreadsheet as it was", async () => {
    expect(await importCsv("a,b\n1")).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(/Row 2 has 1 fields/u) },
    });
    expect(await repo.run("li@acme.com", "app.get", { app: "plan" })).toMatchObject({
      ok: true,
      result: { workbook: { revision: 1, sheets: [{ id: "sheet-1" }] } },
    });
  });
});

test("the chat can fix a circular reference that was saved", async () => {
  repo = await draftsRepo(fake.cube);
  const app = { kind: "spreadsheet", app: "plan", title: "Plan" };
  await repo.run("li@acme.com", "app.create", app);
  const edit = async (revision: number, formula: string, report: boolean) =>
    repo.run("li@acme.com", "app.workbook.edit", {
      app: "plan",
      revision,
      ops: [{ op: "setCells", sheetId: "sheet-1", cells: { A1: { formula } } }],
      report,
    });
  expect(await edit(1, "=A1", false)).toMatchObject({ ok: true });
  expect(await edit(2, "=A1+1", true)).toMatchObject({
    ok: false,
    error: { message: matching(/Circular reference in Sheet1!A1/u) },
  });
  expect(await edit(2, "=1+1", true)).toMatchObject({ ok: true, result: { revision: 3 } });
});

test("undoing a deleted row never publishes what only the draft held there", async () => {
  repo = await draftsRepo(fake.cube);
  const run = async (name: string, input: object) => repo.run("li@acme.com", name, input);
  const edit = async (revision: number, ops: unknown) =>
    answer(
      WorkbookSaved,
      await run("app.workbook.edit", { app: "plan", revision, ops, report: false }),
    );
  const sheetId = "sheet-1";
  await run("app.create", { kind: "spreadsheet", app: "plan", title: "Plan" });
  const total = { id: "total", sheetId, name: "total", range: "B1", protected: true };
  const first = { A1: { value: 1 }, B1: { formula: "=A1*2" }, D9: { text: "Old" } };
  const named = await edit(1, [
    { op: "setCells", sheetId, cells: first },
    { op: "defineRange", ...total },
  ]);
  expect(named.draft?.outputs).toEqual(["total"]);
  await run("draft.publish", { kind: "app", name: "plan", version: named.draft?.version });
  const { workbook } = answer(Plan, await run("app.get", { app: "plan" }));
  const drafted = await edit(workbook.revision, [
    { op: "setCells", sheetId, cells: { A1: { value: 2 }, D9: { text: "Draft only" } } },
  ]);
  const deleted = await edit(drafted.revision, [
    { op: "deleteLines", sheetId, axis: "row", start: 9, count: 1 },
  ]);
  await edit(deleted.revision, deleted.undo);
  expect((await publishedPlan()).sheets[0]?.cells).toEqual(first);
});
