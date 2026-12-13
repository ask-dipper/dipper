import { beforeEach, describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { logOf } from "./client-repo.ts";

const fake = salesCube();
const owner = "li@acme.com";
const viewer = "sam@acme.com";
const editor = "omar@acme.com";
const create = "app.workbook.create";
const edit = "app.workbook.edit";
const app = "forecast";
const start = { app, title: "Forecast" };
const input = { op: "setCells", sheetId: "sheet-1", cells: { B2: { value: 80 } } };
const first = { app, revision: 1, ops: [input] };
const added = { op: "addSheet", sheetId: "totals", name: "Totals" };
const total = {
  formula: "=Sheet1!B2*1.25",
  format: "$#,##0.00",
  bold: true,
  size: 14,
  align: "right",
};
let repo: DraftsRepo;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
});

async function shared() {
  await repo.run(owner, create, start);
  expect(
    await repo.run(owner, "app.set", { app, visibility: "restricted", groups: ["finance"] }),
  ).toMatchObject({ ok: true });
}

describe("a spreadsheet app", () => {
  it("reopens a committed cross-sheet formula with its format but no cached result or draft", async () => {
    expect(await repo.run(owner, create, start)).toMatchObject({
      ok: true,
      result: { app, revision: 1 },
    });
    const ops = [input, added, { op: "setCells", sheetId: "totals", cells: { A1: total } }];
    const changed = await repo.run(owner, edit, { app, revision: 1, ops });
    expect(changed).toMatchObject({ ok: true, result: { revision: 2 } });
    const reopened = await repo.run(owner, "app.get", { app });
    expect(reopened).toMatchObject({
      ok: true,
      result: {
        id: app,
        owner,
        can: { edit: true },
        workbook: {
          version: 1,
          revision: 2,
          sheets: [
            { id: "sheet-1", name: "Sheet1", kind: "sheet", cells: input.cells },
            { id: "totals", name: "Totals", kind: "sheet", cells: { A1: total } },
          ],
        },
      },
    });
    expect(reopened).not.toHaveProperty("result.draft");
    const file = await readFile(join(repo.repoDir, "apps", app, "app.yaml"), "utf8");
    expect(file).toContain("=Sheet1!B2*1.25");
    expect(file).not.toContain("100");
    expect((await logOf(repo.repoDir)).slice(0, 2)).toEqual([
      'li@acme.com: Edit spreadsheet "Forecast"',
      'li@acme.com: Create spreadsheet "Forecast"',
    ]);
  });

  it("starts private, appears in Apps after sharing and refuses hidden, viewer and locked edits", async () => {
    expect(await repo.run(viewer, create, start)).toMatchObject({ error: { code: "forbidden" } });
    await repo.run(owner, create, start);
    expect(await repo.run(editor, "app.get", { app })).toMatchObject({
      error: { code: "not_found" },
    });
    expect(await repo.run(editor, edit, first)).toMatchObject({ error: { code: "not_found" } });
    expect(JSON.stringify(await repo.run(viewer, "app.list", {}))).not.toContain("Forecast");
    await repo.run(owner, "app.set", { app, visibility: "restricted", groups: ["finance"] });
    expect(await repo.run(viewer, "app.list", {})).toHaveProperty(
      "result",
      expect.arrayContaining([expect.objectContaining({ id: app, workbookRevision: 1 })]),
    );
    expect(await repo.run(viewer, "app.get", { app })).toMatchObject({
      ok: true,
      result: { can: { edit: false } },
    });
    expect(await repo.run(viewer, edit, first)).toMatchObject({ error: { code: "forbidden" } });
    await repo.run(owner, "app.set", { app, locked: true });
    expect(await repo.run(editor, edit, first)).toMatchObject({ error: { code: "forbidden" } });
    expect(await repo.run(owner, edit, first)).toMatchObject({ ok: true });
    await repo.run(owner, "app.set", { app, archived: true });
    expect(await repo.run(owner, "app.get", { app })).not.toHaveProperty("result.workbook");
    expect(await repo.run(owner, edit, { ...first, revision: 2 })).toMatchObject({
      error: { code: "archived" },
    });
  });

  it("commits exactly one of two changes to the same revision", async () => {
    await shared();
    const results = await Promise.all([
      repo.run(owner, edit, first),
      repo.run(editor, edit, { ...first, ops: [added] }),
    ]);
    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    expect(results.find(({ ok }) => !ok)).toMatchObject({ error: { code: "conflict" } });
    expect(await repo.run(viewer, "app.get", { app })).toMatchObject({
      result: { workbook: { revision: 2 } },
    });
  });

  it("undo is an ordinary atomic write and checks current rights and revision again", async () => {
    await shared();
    const result = await repo.run(editor, edit, { ...first, ops: [added, input] });
    const undo = {
      app,
      revision: 2,
      ops: [
        { op: "setCells", sheetId: "sheet-1", cells: { B2: null } },
        { op: "removeSheet", sheetId: "totals" },
      ],
    };
    expect(result).toMatchObject({ ok: true, result: { revision: 2, undo: undo.ops } });
    await repo.run(owner, "app.set", { app, locked: true });
    expect(await repo.run(editor, edit, undo)).toMatchObject({ error: { code: "forbidden" } });
    expect(await repo.run(owner, edit, undo)).toMatchObject({
      ok: true,
      result: { revision: 3, undo: [added, input] },
    });
    expect(await repo.run(owner, edit, undo)).toMatchObject({ error: { code: "conflict" } });
    expect(await repo.run(viewer, "app.get", { app })).toMatchObject({
      result: { workbook: { sheets: [{ cells: {} }] } },
    });
  });

  it("persists manual row and column sizes and undoes them as one edit", async () => {
    await repo.run(owner, create, start);
    const sizes = { columns: { A: 180, AZ: 123.5 }, rows: { 8: 50 } };
    const resize = { op: "setSizes", sheetId: "sheet-1", sizes };
    const reset = { ...resize, sizes: null };
    expect(await repo.run(owner, edit, { ...first, ops: [resize] })).toMatchObject({
      ok: true,
      result: { revision: 2, undo: [reset] },
    });
    expect(await repo.run(owner, "app.get", { app })).toMatchObject({
      result: { workbook: { sheets: [{ sizes }] } },
    });
    expect(await repo.run(owner, edit, { app, revision: 2, ops: [reset] })).toMatchObject({
      ok: true,
      result: { revision: 3, undo: [resize] },
    });
    expect(await repo.run(owner, "app.get", { app })).not.toHaveProperty(
      "result.workbook.sheets.0.sizes",
    );
  });

  it("rejects a whole paste or batch if any operation is invalid", async () => {
    await repo.run(owner, create, start);
    for (const bad of [
      { ...added, name: "sHeEt1" },
      { ...added, sheetId: "sheet-1" },
      { ...added, name: "bad/name" },
      { ...input, sheetId: "missing" },
      { ...input, cells: { A0: { text: "bad address" } } },
      { ...input, cells: { A1: { ...total, value: 100 } } },
      { ...input, cells: { A1: { formula: "not a formula" } } },
      { ...input, cells: { A1: { font: "Arial" } } },
      { ...input, cells: { A1: { value: Infinity } } },
      { op: "setSizes", sheetId: "sheet-1", sizes: { columns: { BA: 55 }, rows: {} } },
      { op: "setSizes", sheetId: "sheet-1", sizes: { columns: {}, rows: { 3: -5 } } },
      { op: "removeSheet", sheetId: "sheet-1" },
      { ...added, kind: "warehouse" },
    ]) {
      expect(await repo.run(owner, edit, { ...first, ops: [input, bad] })).toMatchObject({
        error: { code: "invalid_input" },
      });
    }
    expect(await repo.run(owner, "app.get", { app })).toMatchObject({
      result: { workbook: { revision: 1, sheets: [{ cells: {} }] } },
    });
  });

  it("refuses dashboard captures before starting a browser", async () => {
    await repo.run(owner, create, start);
    for (const { command, request } of [
      { command: "view.screenshot", request: { app } },
      { command: "export.app", request: { app, format: "png" } },
      { command: "export.app", request: { app, format: "pdf" } },
    ]) {
      expect(await repo.run(owner, command, request)).toMatchObject({
        error: {
          code: "invalid_input",
          message:
            "Spreadsheet screenshots and exports aren’t available. Use app.get to read the workbook.",
        },
      });
    }
  });

  it("does not overwrite apps or drafts, or let dashboard edits replace a workbook", async () => {
    await repo.run(owner, "app.create", { app: "taken", title: "A dashboard" });
    for (const id of ["sales", "taken"]) {
      expect(await repo.run(owner, create, { ...start, app: id })).toMatchObject({
        error: { code: "conflict" },
      });
    }
    expect(await repo.run(owner, edit, { ...first, app: "sales" })).toMatchObject({
      error: { code: "invalid_input" },
    });
    await repo.run(owner, create, start);
    expect(await repo.run(owner, "app.draft.get", { app })).toMatchObject({
      error: { code: "invalid_input" },
    });
    expect(
      await repo.run(owner, "app.copy", { from: app, app: "copy", title: "Copy" }),
    ).toMatchObject({ error: { code: "invalid_input" } });
  });
});
