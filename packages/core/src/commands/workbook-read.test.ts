import { expect, it } from "bun:test";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();
const owner = "li@acme.com";
const viewer = "sam@acme.com";
const app = "quarter";
const selection = { app, sheetId: "sheet-1", range: "B2:D2", revision: 2 };
const read = "app.workbook.read";
const edit = "app.workbook.edit";

async function plan() {
  const repo = await draftsRepo(fake.cube);
  await repo.run(owner, "app.workbook.create", { app, title: "Quarter" });
  const rate = { value: 0.04, format: "0%", bold: true };
  expect(
    await repo.run(owner, edit, {
      app,
      revision: 1,
      ops: [
        {
          op: "setCells",
          sheetId: "sheet-1",
          cells: { B2: rate, C2: rate, D2: rate, AA1000: { text: "=25" } },
        },
        { op: "addSheet", sheetId: "model", name: "Forecast" },
        {
          op: "setCells",
          sheetId: "model",
          cells: {
            B4: { formula: "=ROUND(100000*(1+Sheet1!B2),0)" },
            C4: { formula: "=ROUND(B4*(1+Sheet1!C2),0)" },
            D4: { formula: "=ROUND(C4*(1+Sheet1!D2),0)" },
            E4: { formula: "=SUM(B4:D4)" },
          },
        },
      ],
    }),
  ).toMatchObject({ ok: true });
  return repo;
}

it("reads a bounded selection with calculated values, using the app's current access and revision", async () => {
  const repo = await plan();
  const quarter = { ...selection, sheetId: "model", range: "E4" };
  expect(await repo.run(viewer, read, quarter)).toMatchObject({ error: { code: "not_found" } });
  await repo.run(owner, "app.set", { app, visibility: "restricted", groups: ["finance"] });
  expect(await repo.run(viewer, read, quarter)).toMatchObject({
    result: {
      revision: 2,
      name: "Forecast",
      cells: [{ address: "E4", cell: { formula: "=SUM(B4:D4)" }, result: 324646 }],
    },
  });
  expect(await repo.run(owner, read, { ...selection, range: "AA1000" })).toMatchObject({
    result: { cells: [{ address: "AA1000", result: "=25" }] },
  });
  expect(await repo.run(owner, read, { ...selection, revision: 1 })).toMatchObject({
    error: { code: "conflict" },
  });
  for (const range of ["A0", "BA4", "D4:B2", "A1:AZ1000"]) {
    expect(await repo.run(owner, read, { ...selection, range })).toMatchObject({
      error: { code: "invalid_input" },
    });
  }
}, 20000);

it("reports the three inputs and four recalculated cells, keeping the file free of results", async () => {
  const repo = await plan();
  const rate = { value: 0.05, format: "0%", bold: true };
  const update = {
    app,
    revision: 2,
    report: true,
    ops: [{ op: "setCells", sheetId: "sheet-1", cells: { B2: rate, C2: rate, D2: rate } }],
  };
  const result = await repo.run(owner, edit, update);
  expect(result).toMatchObject({
    result: {
      revision: 3,
      impact: {
        total: 7,
        changes: [
          { sheet: "Sheet1", address: "B2", before: 0.04, after: 0.05 },
          { address: "C2" },
          { address: "D2" },
          { sheet: "Forecast", address: "B4", before: 104000, after: 105000 },
          { address: "C4", before: 108160, after: 110250 },
          { address: "D4", before: 112486, after: 115763 },
          { address: "E4", before: 324646, after: 331013 },
        ],
      },
    },
  });
  expect(JSON.stringify(await repo.run(owner, "app.get", { app }))).not.toContain("331013");
  expect(await repo.run(owner, edit, update)).toMatchObject({ error: { code: "conflict" } });
}, 20000);
