// What a warehouse tab says when its rows don't all fit, and what reads it hears, through the
// app.workbook commands with a fake Cube.
import { afterEach, beforeEach, expect, it } from "bun:test";
import { WarehousePreview } from "@dipper/contracts";
import { Value } from "typebox/value";
import { clientRepo, contextIn } from "../../../test/client-repo.ts";
import { startFakeCube, type FakeCube } from "../../../cube/fake.ts";
import { cubeForRequest } from "../../../cube/request.ts";
import { runCommand } from "../../../registry.ts";

const LI = "li@acme.com";
const DATASET = { measures: ["orders.count"], dimensions: ["orders.status"] };

let fake: FakeCube;
let repoDir: string;
let rows: number;

const run = async (command: string, input: object) =>
  runCommand(
    command,
    { app: "plan", ...input },
    contextIn(repoDir, LI, { ...cubeForRequest(fake.cube), owner: LI }),
  );

beforeEach(async () => {
  repoDir = await clientRepo(true);
  fake = await startFakeCube({
    load(_query, response) {
      const data = Array.from({ length: rows }, (_row, at) => ({
        "orders.status": `status ${String(at)}`,
        "orders.count": 1,
      }));
      const annotation = {
        measures: { "orders.count": { title: "Orders", type: "number" } },
        dimensions: { "orders.status": { title: "Status", type: "string" } },
        timeDimensions: {},
      };
      response.end(JSON.stringify({ annotation, data }));
    },
  });
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.status", kind: "dimension", type: "string" },
  ]);
  await run("app.workbook.create", { title: "Plan" });
});

afterEach(() => {
  fake.close();
});

/** Adds the tab, then reads the blank tab beside it, where a formula over it would be. */
async function addTab(dataset: object) {
  const source = { layout: "flat", dataset };
  const shown = await run("app.workbook.preview", { revision: 1, source });
  const { preview, summary } = Value.Parse(WarehousePreview, shown.ok ? shown.result : undefined);
  const tab = { op: "addWarehouse", sheetId: "rows", name: "Rows", source, preview };
  expect(await run("app.workbook.edit", { revision: 1, ops: [tab] })).toMatchObject({ ok: true });
  const read = await run("app.workbook.read", {
    sheetId: "sheet-1",
    revision: 2,
    range: "A1:A1",
  });
  return { summary, read };
}

it("says how many rows it left out, on the tabs whose formulas read it too", async () => {
  rows = 1200;
  const said =
    "Shows the first 999 of 1,200 rows, all that fit. Formulas that read this tab miss the rest.";
  const { summary, read } = await addTab(DATASET);
  expect(summary).toContain(said);
  expect(read).toMatchObject({ ok: true, result: { warnings: [`Rows · ${said}`] } });
});

it("passes the warning on to a spreadsheet linked to it, without naming the source's tabs", async () => {
  rows = 1200;
  await addTab(DATASET);
  const total = {
    op: "setCells",
    sheetId: "sheet-1",
    cells: { A1: { formula: "=SUM(Rows!B:B)" } },
  };
  const range = {
    op: "defineRange",
    id: "total",
    name: "Total",
    sheetId: "sheet-1",
    range: "A1",
    protected: false,
  };
  const named = await run("app.workbook.edit", { revision: 2, ops: [total, range] });
  expect(named).toMatchObject({ ok: true });
  await run("app.workbook.create", { app: "board", title: "Board" });
  const source = { app: "plan", id: "total" };
  const link = { op: "addOutput", sheetId: "linked", name: "Linked", source };
  const linked = await run("app.workbook.edit", { app: "board", revision: 1, ops: [link] });
  expect(linked).toMatchObject({ ok: true });
  const cells = { app: "board", sheetId: "linked", revision: 2, range: "A1:A1" };
  expect(await run("app.workbook.read", cells)).toMatchObject({
    result: {
      warnings: [
        "Linked · A linked source has no room for some of its rows, so these values may miss them.",
      ],
    },
  });
});

it("says there are more when it doesn't know how many", async () => {
  rows = 5001;
  expect((await addTab(DATASET)).summary).toContain("the first 999 of more than 5,000 rows");
});

it("doesn't warn of rows the source's own limit left out", async () => {
  rows = 11;
  const { read } = await addTab({ ...DATASET, limit: 10 });
  expect(read).toMatchObject({ ok: true });
  expect(JSON.stringify(read)).not.toContain("warnings");
});
