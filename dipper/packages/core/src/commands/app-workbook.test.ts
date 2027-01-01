// app.workbook.edit's importCsv: a CSV's text becomes an ordinary editable tab.
import { beforeEach, describe, expect, it } from "bun:test";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const fake = salesCube();
let repo: DraftsRepo;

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
