import { expect, it } from "bun:test";
import Type from "typebox";
import { draftSummary, memoryAppDrafts } from "../apps/drafts/draft.ts";
import { Value } from "typebox/value";
import { WorkbookSaved, type WorkbookCell } from "@dipper/contracts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

function containing(items: unknown[]): unknown {
  return expect.arrayContaining(items);
}
const fake = salesCube();
const owner = "li@acme.com";
const editor = "omar@acme.com";
const viewer = "sam@acme.com";
const app = "plan";
const command = "app.workbook.edit";
const sheetId = "sheet-1";
const protect = {
  op: "defineRange",
  sheetId: "model",
  id: "total",
  name: "quarter_total",
  range: "C2",
  protected: true,
};
const set = (cells: Record<string, WorkbookCell | null>) => ({ op: "setCells", sheetId, cells });

async function edit(repo: DraftsRepo, revision: number, ...ops: unknown[]) {
  const saved = await repo.run(owner, command, { app, revision, ops });
  if (!saved.ok || !Value.Check(WorkbookSaved, saved.result)) {
    throw new Error(JSON.stringify(saved));
  }
  return saved.result;
}

async function plan() {
  const repo = await draftsRepo(fake.cube);
  await repo.run(owner, "app.workbook.create", { app, title: "Plan" });
  await repo.run(owner, "app.set", { app, visibility: "restricted", groups: ["finance"] });
  await edit(
    repo,
    1,
    set({ A1: { value: 10 }, B1: { value: 1 } }),
    { op: "addSheet", sheetId: "model", name: "Forecast" },
    {
      op: "setCells",
      sheetId: "model",
      cells: {
        A2: { formula: "=Sheet1!A1+Sheet1!B1*0" },
        B2: { formula: "=A2*2" },
        C2: { formula: "=SUM(B2,1)" },
        D2: { formula: "=C2*10" },
      },
    },
  );
  return repo;
}

async function protectedPlan() {
  const repo = await plan();
  const first = await edit(repo, 2, protect);
  expect(first).toMatchObject({ draft: { version: 1 } });
  expect(await repo.run(owner, "app.publish", { app, version: 1 })).toMatchObject({ ok: true });
  return { repo, revision: await current(repo) };
}

async function current(repo: DraftsRepo) {
  const opened = await repo.run(owner, "app.get", { app });
  if (
    !opened.ok ||
    !Value.Check(
      Type.Object({ workbook: Type.Object({ revision: Type.Integer() }) }),
      opened.result,
    )
  ) {
    throw new Error("No workbook");
  }
  return opened.result.workbook.revision;
}

it("keeps a mixed paste in one shared draft and saves unrelated work and formatting across discard", async () => {
  const { repo, revision } = await protectedPlan();
  const paste = await edit(repo, revision, set({ A1: { value: 25 }, F9: { text: "paste" } }));
  const version = paste.draft?.version;
  expect(version).toBeDefined();
  const read = async (who: string) => repo.run(who, "app.get", { app });
  expect(await read(viewer)).not.toHaveProperty("result.draft");
  expect(await read(viewer)).toMatchObject({
    result: { workbook: { sheets: [{ cells: { A1: { value: 10 } } }, {}] } },
  });
  expect(await repo.run(editor, "app.draft.get", { app })).toMatchObject({
    result: {
      version,
      app: { workbook: { sheets: [{ cells: { A1: { value: 25 }, F9: { text: "paste" } } }, {}] } },
      review: {
        outputs: [{ name: "quarter_total", consumers: containing(["Forecast!D2"]) }],
        changes: containing([
          { sheet: "Forecast", address: "C2", before: 21, after: 51, formula: "=SUM(B2,1)" },
        ]),
      },
    },
  });
  expect(await repo.run(viewer, "app.draft.get", { app })).toMatchObject({ ok: false });
  expect(
    await repo.run(editor, command, { app, revision, ops: [set({ A1: { value: 3 } })] }),
  ).toMatchObject({ error: { code: "conflict" } });
  const style = await edit(repo, paste.revision, set({ A1: { value: 25, bold: true } }), {
    op: "setCells",
    sheetId: "model",
    cells: { C2: { formula: "=SUM(B2,1)", color: "#004488" } },
  });
  const scratch = await edit(repo, style.revision, set({ G9: { text: "independent" } }));
  const seen = await read(viewer);
  expect(JSON.stringify(seen)).not.toContain("paste");
  expect(seen).toMatchObject({
    result: {
      workbook: {
        sheets: [
          { cells: { A1: { value: 10, bold: true }, G9: { text: "independent" } } },
          { cells: { C2: { color: "#004488" } } },
        ],
      },
    },
  });
  expect(await repo.run(owner, "app.publish", { app, version })).toMatchObject({
    error: { code: "conflict" },
  });
  expect(
    await repo.run(editor, "app.discard", { app, version: scratch.draft?.version }),
  ).toMatchObject({ ok: true });
  expect(await read(viewer)).toEqual(seen);
  expect(await read(owner)).not.toHaveProperty("result.draft");
  expect(await current(repo)).toBeGreaterThan(scratch.revision);
}, 45000);

it("follows referenced inputs even when the result is equal and validates formulas and access again", async () => {
  const { repo, revision } = await protectedPlan();
  const change = await edit(repo, revision, set({ B1: { value: 99 } }));
  expect(change.draft).toBeDefined();
  const broken = await edit(repo, change.revision, {
    op: "setCells",
    sheetId: "model",
    cells: { C2: { formula: "=Missing!A1" } },
  });
  expect(
    await repo.run(owner, "app.publish", { app, version: broken.draft?.version }),
  ).toMatchObject({ error: { code: "invalid_input" } });
  const fixed = await edit(repo, broken.revision, {
    op: "setCells",
    sheetId: "model",
    cells: { C2: { formula: "=B2+2" } },
  });
  await repo.run(owner, "app.set", { app, locked: true });
  expect(
    await repo.run(editor, "app.publish", { app, version: fixed.draft?.version }),
  ).toMatchObject({ ok: false });
  expect(await repo.run(editor, "app.get", { app })).not.toHaveProperty("result.draft");
  expect(
    await repo.run(owner, "app.publish", { app, version: fixed.draft?.version }),
  ).toMatchObject({ ok: true });
  expect(await repo.run(viewer, "app.get", { app })).toMatchObject({
    result: {
      workbook: {
        sheets: [{ cells: { B1: { value: 99 } } }, { cells: { C2: { formula: "=B2+2" } } }],
      },
    },
  });
}, 45000);

it("keeps a published output's identity when moved and checks both sides of a live link", async () => {
  const repo = await plan();
  const named = { ...protect, protected: false };
  await edit(repo, 2, named, {
    op: "setCells",
    sheetId: "model",
    cells: { E2: { formula: "=quarter_total+2" } },
  });
  const other = "executive";
  await repo.run(owner, "app.workbook.create", { app: other, title: "Executive summary" });
  await repo.run(owner, "app.set", { app: other, visibility: "workspace" });
  const link = {
    op: "addOutput",
    sheetId: "result",
    name: "Plan revenue",
    source: { app, id: "total" },
  };
  expect(await repo.run(owner, command, { app: other, revision: 1, ops: [link] })).toMatchObject({
    ok: true,
  });
  const output = async (who: string) =>
    repo.run(who, "app.workbook.read", { app: other, revision: 2, sheetId: "result", range: "A1" });
  expect(await output(viewer)).toMatchObject({ result: { cells: [{ result: 21 }] } });
  expect(await repo.run(viewer, "app.get", { app: other })).toMatchObject({
    result: { workbook: { sheets: [{}, { label: "Plan · quarter_total" }] } },
  });
  const denied = await output("ana@acme.com");
  expect(denied).toMatchObject({ ok: false });
  expect(JSON.stringify(denied)).not.toContain("quarter_total");
  expect(
    await repo.run(owner, command, {
      app: other,
      revision: 2,
      ops: [{ ...set({ A1: { value: 6 } }), sheetId: "result" }],
    }),
  ).toMatchObject({ ok: false });
  expect(
    await repo.run(owner, command, {
      app,
      revision: 3,
      ops: [{ op: "removeRange", sheetId: "model", id: "total" }],
    }),
  ).toMatchObject({ ok: false });
  const moved = await edit(repo, 3, { ...named, range: "B2" });
  expect(moved.draft).toBeDefined();
  const review = await repo.run(owner, "app.draft.get", { app });
  expect(review).toMatchObject({
    result: {
      review: {
        outputs: [{ id: "total", consumers: containing(["Executive summary", "Forecast!E2"]) }],
      },
    },
  });
  expect(await output(owner)).toMatchObject({ result: { cells: [{ result: 21 }] } });
  expect(
    await repo.run(owner, "app.publish", { app, version: moved.draft?.version }),
  ).toMatchObject({ ok: true });
  expect(await output(viewer)).toMatchObject({ result: { cells: [{ result: 20 }] } });
  const next = await edit(repo, await current(repo), set({ A1: { value: 20 } }));
  expect(next.draft).toBeDefined();
  await repo.run(owner, "app.set", { app, visibility: "restricted", groups: [] });
  expect(await output(viewer)).toMatchObject({ ok: false });
}, 50000);

it("rejects invalid names, reversed ranges and structural damage, and keeps a direct change staged", async () => {
  const { repo, revision } = await protectedPlan();
  for (const change of [
    { name: "ABC123" },
    { range: "C2:A1" },
    { name: "A1" },
    { name: "true" },
    { name: "Revenue total" },
    { id: "different", name: "QUARTER_TOTAL" },
  ]) {
    expect(
      await repo.run(owner, command, { app, revision, ops: [{ ...protect, ...change }] }),
    ).toMatchObject({ error: { code: "invalid_input" } });
  }
  const direct = await edit(repo, revision, {
    op: "setCells",
    sheetId: "model",
    cells: { C2: { value: 777 } },
  });
  expect(direct.draft).toBeDefined();
  expect(
    await repo.run(owner, command, {
      app,
      revision: direct.revision,
      ops: [
        { op: "setCells", sheetId: "model", cells: { A2: null, B2: null, C2: null, D2: null } },
        { op: "removeSheet", sheetId: "model" },
      ],
    }),
  ).toMatchObject({ ok: false });
  expect(
    await repo.run(owner, "app.workbook.read", {
      app,
      sheetId: "model",
      range: "C2",
      revision: direct.revision,
    }),
  ).toMatchObject({ result: { cells: [{ result: 777 }] } });
  expect(await repo.run(viewer, "app.get", { app })).toMatchObject({
    result: { workbook: { sheets: [{}, { cells: { C2: { formula: "=SUM(B2,1)" } } }] } },
  });
}, 25000);

it("shows the sheet's displayed percentage and currency alongside the underlying amounts", async () => {
  const repo = await draftsRepo(fake.cube);
  await repo.run(owner, "app.workbook.create", { app, title: "Plan" });
  const rates = { value: 0.05, format: "0%" };
  const total = { value: 331013, format: "$#,##0" };
  await edit(repo, 1, set({ C2: rates, D2: total }));
  const named = await edit(
    repo,
    2,
    { ...protect, sheetId, range: "C2:D2" },
    set({ C2: { ...rates, value: 0.06 }, D2: { ...total, value: 333165 } }),
  );
  expect(named.draft).toBeDefined();
  expect(await repo.run(owner, "app.draft.get", { app })).toMatchObject({
    result: {
      review: {
        changes: [
          { before: 0.05, after: 0.06, shownBefore: "5%", shownAfter: "6%" },
          { before: 331013, after: 333165, shownBefore: "$331,013", shownAfter: "$333,165" },
        ],
      },
    },
  });
});

it("clears a committed draft on the next open if interrupted after publishing, and describes approvals", async () => {
  const memory = memoryAppDrafts();
  let blocked = true;
  const repo = await draftsRepo(fake.cube, undefined, {
    ...memory,
    update: async (id, version, body) => {
      if (!body && blocked) {
        blocked = false;
        throw new Error("Unexpected interruption");
      }
      return memory.update(id, version, body);
    },
  });
  await repo.run(owner, "app.workbook.create", { app, title: "Receipts" });
  await edit(repo, 1, { ...protect, sheetId });
  expect(await draftSummary(repo.as(owner), app, 1)).toContain("quarter_total");
  expect(await draftSummary(repo.as(viewer), app, 1)).toBeUndefined();
  expect(await repo.run(owner, "app.publish", { app, version: 1 })).toMatchObject({ ok: true });
  const opened = await repo.run(owner, "app.get", { app });
  expect(opened).not.toHaveProperty("result.draft");
  expect((await memory.get(app)).draft).toBeUndefined();
});

it("keeps formatting and scratch edits on the same logical row while a protected move is in review", async () => {
  const { repo, revision } = await protectedPlan();
  const row = { op: "moveLines", sheetId, axis: "row", start: 1, count: 1, to: 3 };
  const moved = await edit(repo, revision, row);
  expect(moved.draft?.outputs).toContain("quarter_total");
  const style = await edit(repo, moved.revision, set({ A3: { value: 10, bold: true } }));
  const scratch = await edit(repo, style.revision, set({ G3: { text: "follows A3" } }));
  const live = await repo.run(viewer, "app.get", { app });
  expect(live).toMatchObject({
    result: {
      workbook: {
        sheets: [{ cells: { A1: { value: 10, bold: true }, G1: { text: "follows A3" } } }, {}],
      },
    },
  });
  expect(live).not.toHaveProperty("result.workbook.sheets.0.cells.A3");
  expect(
    await repo.run(editor, "app.discard", { app, version: scratch.draft?.version }),
  ).toMatchObject({ ok: true });
  expect(await repo.run(viewer, "app.get", { app })).toEqual(live);
}, 45000);

it("keeps edits to inserted draft rows out of the published address until the move and the values publish", async () => {
  const { repo, revision } = await protectedPlan();
  const changed = await edit(repo, revision, {
    op: "insertLines",
    sheetId,
    axis: "row",
    start: 1,
    count: 1,
  });
  // A new top row has no published address. Column widths still do.
  const width = await edit(repo, changed.revision, {
    op: "setSizes",
    sheetId,
    sizes: { rows: {}, columns: { B: 170 } },
  });
  expect(await repo.run(viewer, "app.get", { app })).toMatchObject({
    result: { workbook: { sheets: [{ sizes: { columns: { B: 170 } } }, {}] } },
  });
  const scratch = await edit(repo, width.revision, set({ J1: { text: "new heading" } }));
  expect(await repo.run(viewer, "app.get", { app })).not.toHaveProperty(
    "result.workbook.sheets.0.cells.J1",
  );
  expect(
    await repo.run(editor, "app.publish", { app, version: scratch.draft?.version }),
  ).toMatchObject({ ok: true });
  expect(await repo.run(viewer, "app.get", { app })).toMatchObject({
    result: {
      workbook: {
        sheets: [
          { cells: { A2: { value: 10 }, J1: { text: "new heading" } } },
          { cells: { A2: { formula: "=Sheet1!A2+Sheet1!B2*0" } } },
        ],
      },
    },
  });
}, 45000);

it("keeps a formula that uses a draft sheet name out of published cells, even in an independent corner", async () => {
  const { repo, revision } = await protectedPlan();
  const renamed = await edit(repo, revision, { op: "renameSheet", sheetId, name: "Inputs" });
  expect(renamed.draft?.outputs).toContain("quarter_total");
  const next = await edit(repo, renamed.revision, set({ G7: { formula: "=Inputs!A1" } }));
  expect(await repo.run(viewer, "app.get", { app })).not.toHaveProperty(
    "result.workbook.sheets.0.cells.G7",
  );
  expect(await repo.run(editor, "app.draft.get", { app })).toMatchObject({
    result: {
      version: next.draft?.version,
      app: {
        workbook: { sheets: [{ name: "Inputs", cells: { G7: { formula: "=Inputs!A1" } } }, {}] },
      },
    },
  });
}, 45000);

it("keeps an unpublished assumption private when an editor duplicates its sheet and edits the copy", async () => {
  const { repo, revision } = await protectedPlan();
  const change = await edit(repo, revision, set({ A1: { value: 35 } }));
  const copy = await edit(repo, change.revision, {
    op: "duplicateSheet",
    sheetId,
    id: "scenario",
    name: "Scenario",
  });
  const note = await edit(repo, copy.revision, {
    op: "setCells",
    sheetId: "scenario",
    cells: { E3: { text: "Working model" } },
  });
  const published = await repo.run(viewer, "app.get", { app });
  expect(published).toMatchObject({
    result: { workbook: { sheets: [{ cells: { A1: { value: 10 } } }, { id: "model" }] } },
  });
  expect(published).not.toHaveProperty("result.workbook.sheets.2");
  expect(await repo.run(editor, "app.draft.get", { app })).toMatchObject({
    result: {
      app: {
        workbook: {
          sheets: [
            {},
            { id: "scenario", cells: { A1: { value: 35 }, E3: { text: "Working model" } } },
            {},
          ],
        },
      },
    },
  });
  expect(
    await repo.run(editor, "app.discard", { app, version: note.draft?.version }),
  ).toMatchObject({ ok: true });
  expect(await repo.run(viewer, "app.get", { app })).toEqual(published);
}, 45000);

it("maps a second move and manual sizes back to the live row and column while the layout is in review", async () => {
  const { repo, revision } = await protectedPlan();
  const size = (columns: Record<string, number>, rows: Record<string, number>) => ({
    op: "setSizes",
    sheetId,
    sizes: { columns, rows },
  });
  const initial = await edit(repo, revision, size({ A: 115, B: 130 }, { "1": 31 }));
  const row = await edit(repo, initial.revision, {
    op: "moveLines",
    axis: "row",
    sheetId,
    start: 1,
    count: 1,
    to: 4,
  });
  const column = await edit(repo, row.revision, {
    op: "moveLines",
    axis: "column",
    sheetId,
    start: 1,
    count: 1,
    to: 3,
  });
  const resize = await edit(repo, column.revision, size({ C: 180 }, { "4": 47 }));
  const style = await edit(repo, resize.revision, set({ C4: { value: 10, italic: true } }));
  const live = await repo.run(viewer, "app.get", { app });
  expect(live).toMatchObject({
    result: {
      workbook: {
        sheets: [
          {
            cells: { A1: { value: 10, italic: true } },
            sizes: { columns: { A: 180 }, rows: { "1": 47 } },
          },
          {},
        ],
      },
    },
  });
  expect(live).not.toHaveProperty("result.workbook.sheets.0.sizes.columns.B");
  expect(live).not.toHaveProperty("result.workbook.sheets.0.sizes.columns.C");
  expect(
    await repo.run(editor, "app.discard", { app, version: style.draft?.version }),
  ).toMatchObject({ ok: true });
  expect(await repo.run(viewer, "app.get", { app })).toEqual(live);
}, 45000);
