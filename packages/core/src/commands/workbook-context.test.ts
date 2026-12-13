import { expect, it } from "bun:test";
import { NoteDetail } from "../notes/schema.ts";
import { Overview } from "../notes/overview-schema.ts";
import { decision } from "../test/context-notes.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";

const fake = salesCube();
const app = "plan";
const id = "app:plan";
const other = "summary";
const range = {
  op: "defineRange",
  sheetId: "sheet-1",
  id: "total",
  name: "sales_total",
  range: "A1",
  protected: false,
};
const cells = { op: "setCells", sheetId: "sheet-1", cells: { A1: { value: 23 } } };
const link = {
  op: "addOutput",
  sheetId: "totals",
  name: "Sales total",
  source: { app, id: "total" },
};
const remove = { app, confirm: true };

async function spreadsheets() {
  const { call } = await libraryFixture();
  const setup = async (who: string, name: string, input: object) => {
    expect(await call(who, name, input, { cube: fake.cube })).toMatchObject({ ok: true });
  };
  await setup("li", "app.workbook.create", { app, title: "Revenue plan" });
  await setup("li", "app.set", { app, visibility: "restricted", groups: ["finance"] });
  await setup("li", "app.workbook.edit", { app, revision: 1, ops: [cells, range] });
  await setup("omar", "app.workbook.create", { app: other, title: "Private estimate" });
  await setup("omar", "app.workbook.edit", { app: other, revision: 1, ops: [link] });
  return { call, setup };
}

it("refuses deletion while another spreadsheet reads a range, even if the consumer is private", async () => {
  const { call, setup } = await spreadsheets();
  const saved = answer(NoteDetail, await call("li", "note.save", decision(id)));
  const blocked = await call("li", "app.remove", remove);
  expect(blocked).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(JSON.stringify(blocked)).not.toMatch(/Private estimate|summary/u);
  expect(await call("li", "note.get", { id: saved.id })).toMatchObject({ ok: true });
  await setup("omar", "app.remove", { app: other, confirm: true });
  await setup("li", "app.remove", remove);
  expect(await call("li", "note.get", { id: saved.id })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("lists live dependencies of a workbook only when both sides are visible", async () => {
  const { call, setup } = await spreadsheets();
  const incoming = async () => call("li", "note.references", { id });
  const outgoing = async () => call("ana", "note.references", { id: "app:summary" });
  expect(await incoming()).toMatchObject({ ok: true, result: { usedBy: [] } });
  await setup("omar", "app.set", { app: other, visibility: "workspace" });
  expect(await incoming()).toMatchObject({ ok: true, result: { usedBy: [{ id: "app:summary" }] } });
  expect(await outgoing()).toMatchObject({ ok: true, result: { dependsOn: [] } });
  expect(await call("li", "note.references", { id: "app:summary" })).toMatchObject({
    ok: true,
    result: { dependsOn: [{ id }] },
  });
  const summary = answer(
    Overview,
    await call("li", "note.overview", { id: "app:summary" }, { cube: fake.cube }),
  );
  expect(summary.definition).toContain("spreadsheet");
  expect(summary.dependencies).toMatchObject([{ id }]);
  expect(
    JSON.stringify(await call("ana", "note.overview", { id: "app:summary" }, { cube: fake.cube })),
  ).not.toContain("Revenue plan");
});

it("changes the overview and requires a fresh decision check after a published spreadsheet edit", async () => {
  const { call, setup } = await spreadsheets();
  const note = answer(
    NoteDetail,
    await call("li", "note.save", { ...decision(id), onChange: true }),
  );
  await setup("li", "note.verify", {
    id: note.id,
    version: note.version,
    days: 7,
    evidence: "Based on this forecast",
  });
  const read = async () =>
    answer(Overview, await call("sam", "note.overview", { id }, { cube: fake.cube }));
  const before = await read();
  expect(before.notes).toMatchObject([{ status: "Verified" }]);
  await setup("li", "app.workbook.edit", {
    app,
    revision: 2,
    ops: [{ ...cells, cells: { B1: { value: 10 } } }],
  });
  const after = await read();
  expect(after.notes).toMatchObject([{ status: "Stale", version: 3 }]);
  expect(after.evidenceKey).not.toBe(before.evidenceKey);
  expect(after.changes.join(" ")).toContain("Revenue plan changed");
});
it("refuses to create an empty dashboard template from a spreadsheet", async () => {
  const { call } = await spreadsheets();
  expect(await call("li", "template.create", { title: "Board", from: app })).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});
