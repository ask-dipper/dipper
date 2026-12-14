import { beforeEach, expect, it } from "bun:test";
import { WorkbookSaved, type WorkbookCell } from "@dipper/contracts";
import { Value } from "typebox/value";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const owner = "li@acme.com";
const editor = "omar@acme.com";
const viewer = "sam@acme.com";
const app = "budget";
const sheetId = "sheet-1";
const command = "app.workbook.edit";
const other = { op: "addSheet", sheetId: "sales", name: "Sales" };
const rates = {
  op: "defineRange",
  id: "rates",
  sheetId,
  name: "rates",
  range: "B2:B4",
  protected: false,
};
const costs = { B2: { value: 8, format: "$0", bold: true }, B3: { value: 12 }, B4: { value: 20 } };
const sizes = { columns: { B: 146 }, rows: { "2": 57 } };
const del = { op: "deleteSheet", sheetId, name: "Sheet1" };
const set = (cells: Record<string, WorkbookCell | null>, id = sheetId) => ({
  op: "setCells",
  sheetId: id,
  cells,
});
const lines = (op: string, axis: string, start: number, count = 1) => ({
  op,
  sheetId,
  axis,
  start,
  count,
});
const rows = lines("deleteLines", "row", 2);
const resized = { op: "setSizes", sheetId, sizes };
let repo: DraftsRepo;
beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  await repo.run(owner, "app.workbook.create", { app, title: "Budget" });
});
async function run(revision: number, ops: unknown[], who = owner) {
  return repo.run(who, command, { app, revision, ops });
}
async function edit(revision: number, ...ops: unknown[]) {
  const saved = await run(revision, ops);
  if (!saved.ok || !Value.Check(WorkbookSaved, saved.result)) {
    throw new Error(JSON.stringify(saved));
  }
  return saved.result;
}
async function undo(saved: WorkbookSaved) {
  return edit(saved.revision, ...saved.undo);
}
const read = async () => repo.run(owner, "app.get", { app });
function refused(message: RegExp) {
  const match: unknown = expect.stringMatching(message);
  return { error: { code: "invalid_input", message: match } };
}

it("renames quoted cross-sheet references without rewriting text, reorders by ID and undoes both", async () => {
  const formula = '=IF(Sheet1!$B2>0,"Sheet1!B2",SUM(Sheet1!B2:B4))';
  await edit(1, set(costs), other, set({ A1: { formula } }, "sales"));
  const changed = await edit(
    2,
    { op: "renameSheet", sheetId, name: "Sam's plan" },
    { op: "moveSheet", sheetId, position: 2 },
  );
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        sheets: [
          {
            id: "sales",
            cells: {
              A1: { formula: "=IF('Sam''s plan'!$B2>0,\"Sheet1!B2\",SUM('Sam''s plan'!B2:B4))" },
            },
          },
          { id: sheetId, name: "Sam's plan", cells: costs },
        ],
      },
    },
  });
  await undo(changed);
  expect(await read()).toMatchObject({
    result: {
      workbook: { sheets: [{ name: "Sheet1" }, { name: "Sales", cells: { A1: { formula } } }] },
    },
  });
  expect(await run(4, [{ op: "renameSheet", sheetId, name: "sales" }])).toMatchObject(
    refused(/different|unique/i),
  );
  expect(await run(4, [{ op: "moveSheet", sheetId, position: 3 }])).toMatchObject(
    refused(/position/i),
  );
});

it("duplicates authored cells and manual sizes next to their source, without duplicating workbook names", async () => {
  await edit(1, set(costs), resized, rates, other);
  const saved = await edit(2, { op: "duplicateSheet", sheetId, id: "copy", name: "Copy" });
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        ranges: [{ id: "rates", sheetId }],
        sheets: [
          { id: sheetId },
          { id: "copy", name: "Copy", cells: costs, sizes },
          { id: "sales" },
        ],
      },
    },
  });
  await undo(saved);
  expect(await read()).toMatchObject({
    result: { workbook: { sheets: [{ id: sheetId }, { id: "sales" }] } },
  });
});

it("requires an explicit unlock from an editor before changing the sheet or deleting it", async () => {
  await repo.run(owner, "app.set", { app, visibility: "restricted", groups: ["finance"] });
  const lock = { op: "lockSheet", sheetId, locked: true };
  const unlock = { ...lock, locked: false };
  await edit(1, other, lock);
  expect(await read()).toMatchObject({
    result: { workbook: { sheets: [{ locked: true }, { id: "sales" }] } },
  });
  for (const op of [set(costs), resized, rows, del]) {
    expect(await run(2, [op], editor)).toMatchObject(refused(/unlock/i));
  }
  expect(await run(2, [unlock], viewer)).toMatchObject({ error: { code: "forbidden" } });
  expect(await run(2, [unlock, set(costs)], editor)).toMatchObject({ ok: true });
  expect(await read()).toMatchObject({
    result: { workbook: { sheets: [{ cells: costs }, { id: "sales" }] } },
  });
});

it("confirms populated sheet deletion by exact name, restores its original position and refuses the last sheet", async () => {
  expect(await run(1, [del])).toMatchObject(refused(/at least one/i));
  await edit(1, set(costs), resized, other);
  expect(await run(2, [{ ...del, name: "Other" }])).toMatchObject(refused(/name/i));
  const saved = await edit(2, del);
  expect(await read()).toMatchObject({ result: { workbook: { sheets: [{ id: "sales" }] } } });
  await undo(saved);
  expect(await read()).toMatchObject({
    result: { workbook: { sheets: [{ id: sheetId, cells: costs, sizes }, { id: "sales" }] } },
  });
  expect(await run(saved.revision, saved.undo)).toMatchObject({ error: { code: "conflict" } });
});

it("keeps a tab its named ranges or another sheet still need", async () => {
  await edit(1, set(costs), rates, other, set({ A4: { formula: "=Sheet1!B2" } }, "sales"));
  expect(await run(2, [del])).toMatchObject(refused(/rates/));
  expect(await run(2, [{ op: "removeRange", id: "rates", sheetId }, del])).toMatchObject(
    refused(/Sales!A4/),
  );
});

const moveBlock = [
  { ...lines("moveLines", "row", 2, 3), to: 5 },
  { ...lines("moveLines", "column", 2), to: 1 },
];
const insertRows = lines("insertLines", "row", 3, 2);

// Reading a named output recalculates every formula in an isolated worker. Test
// range geometry separately from formula rewriting so neither needs that work.
it("moves and expands a named range with its cells and restores both on undo", async () => {
  await edit(1, set(costs), resized, rates);
  const moved = await edit(2, ...moveBlock);
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        ranges: [{ range: "A5:A7" }],
        sheets: [{ cells: { A5: costs.B2, A7: costs.B4 } }],
      },
    },
  });
  await undo(moved);
  expect(await read()).toMatchObject({
    result: { workbook: { ranges: [{ range: "B2:B4" }], sheets: [{ cells: costs, sizes }] } },
  });
  const inserted = await edit(4, insertRows);
  expect(await read()).toMatchObject({
    result: { workbook: { ranges: [{ range: "B2:B6" }], sheets: [{ cells: { B5: costs.B3 } }] } },
  });
  await undo(inserted);
  expect(await read()).toMatchObject({
    result: { workbook: { ranges: [{ range: "B2:B4" }], sheets: [{ cells: costs, sizes }] } },
  });
  await edit(6, { op: "removeRange", sheetId, id: "rates" });
});

it("moves a block of rows and a column with sizes and relative and absolute formula references", async () => {
  const initial = { ...costs, A6: { formula: "=SUM($B$2:B4)" } };
  await edit(1, set(initial), resized, other, set({ A4: { formula: "=Sheet1!B$2" } }, "sales"));
  const saved = await edit(2, ...moveBlock);
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        sheets: [
          {
            cells: { A5: costs.B2, A6: costs.B3, A7: costs.B4, B3: { formula: "=SUM($A$5:A7)" } },
            sizes: { rows: { "5": 57 }, columns: { A: 146 } },
          },
          { cells: { A4: { formula: "=Sheet1!A$5" } } },
        ],
      },
    },
  });
  await undo(saved);
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        sheets: [{ cells: initial, sizes }, { id: "sales" }],
      },
    },
  });
});

it("inserts within rectangular references, closes the gap on delete and undoes lost values and sizes", async () => {
  const initial = { ...costs, D5: { formula: "=SUM(B2:B4)" } };
  await edit(1, set(initial), resized);
  const saved = await edit(2, insertRows);
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        sheets: [{ cells: { B5: costs.B3, D7: { formula: "=SUM(B2:B6)" } } }],
      },
    },
  });
  await undo(saved);
  expect(await read()).toMatchObject({
    result: { workbook: { sheets: [{ cells: initial, sizes }] } },
  });
  await edit(4, set({ D5: null }));
  const deleted = await edit(5, rows);
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        sheets: [
          { cells: { B2: costs.B3, B3: costs.B4 }, sizes: { rows: {}, columns: sizes.columns } },
        ],
      },
    },
  });
  await undo(deleted);
  expect(await read()).toMatchObject({
    result: { workbook: { sheets: [{ cells: costs, sizes }] } },
  });
});

it("refuses split ranges, invalid positions, dynamic references and data pushed past grid edges atomically", async () => {
  await edit(1, set({ ...costs, AZ1000: { italic: true } }), rates);
  const cases: [unknown, RegExp][] = [
    [rows, /rates/],
    [{ ...lines("moveLines", "row", 3), to: 9 }, /rates/],
    [lines("insertLines", "column", 5), /AZ1000/],
    [lines("deleteLines", "column", 52, 2), /sheet|outside|52/i],
    [{ ...rows, op: "moveLines", to: 1000, count: 2 }, /sheet|outside|1000/i],
  ];
  for (const [op, reason] of cases) {
    expect(await run(2, [set({ C4: { value: 9 } }), op])).toMatchObject(refused(reason));
  }
  expect(
    await run(2, [set({ D1: { formula: '=INDIRECT("B3")' } }), lines("insertLines", "row", 2)]),
  ).toMatchObject(refused(/AZ1000|D1/));
  expect(
    await run(2, [
      set({ AZ1000: null, D1: { formula: '=INDIRECT("B3")' } }),
      lines("insertLines", "row", 2),
    ]),
  ).toMatchObject(refused(/D1/));
  expect(await read()).not.toHaveProperty("result.workbook.sheets.0.cells.C4");
});

it("rejects an intermediate name collision and a replacement the engine cannot address", async () => {
  await edit(1, set(costs), other, set({ A4: { formula: "=Sheet1!B2" } }, "sales"));
  const first = { op: "renameSheet", sheetId, name: "Sales" };
  const second = { op: "renameSheet", sheetId: "sales", name: "Revenue" };
  expect(await run(2, [first, second])).toMatchObject(refused(/different|unique/i));
  expect(await run(2, [{ ...first, name: "Costs!Q1" }])).toMatchObject(refused(/name|reference/i));
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        revision: 2,
        sheets: [{ name: "Sheet1" }, { name: "Sales", cells: { A4: { formula: "=Sheet1!B2" } } }],
      },
    },
  });
});

it("protects the first and last reference while shifting whole-column and whole-row formulas", async () => {
  const formulas = {
    A1: { formula: "=SUM(Sheet1!B:B)" },
    B1: { formula: "=SUM(Sheet1!2:2)" },
    C1: { formula: "=Sheet1!$B$2" },
  };
  await edit(1, set(costs), other, set(formulas, "sales"));
  expect(await run(2, [rows])).toMatchObject(refused(/Sales!/));
  const saved = await edit(2, lines("insertLines", "row", 1), lines("insertLines", "column", 1));
  expect(await read()).toMatchObject({
    result: {
      workbook: {
        sheets: [
          {},
          {
            cells: {
              A1: { formula: "=SUM(Sheet1!C:C)" },
              B1: { formula: "=SUM(Sheet1!3:3)" },
              C1: { formula: "=Sheet1!$C$3" },
            },
          },
        ],
      },
    },
  });
  await undo(saved);
  expect(await read()).toMatchObject({
    result: { workbook: { sheets: [{}, { cells: formulas }] } },
  });
}, 20000);
