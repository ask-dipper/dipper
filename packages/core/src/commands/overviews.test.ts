import { expect, it } from "bun:test";
import Type from "typebox";
import { libraryFixture } from "../test/library.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { decision } from "../test/context-notes.ts";
import { NoteDetail } from "../notes/schema.ts";
import { NOW } from "./client-repo.ts";

const cube = salesCube();
const id = "component:sales:orders",
  metric = "metric:orders.count";
const target = { id };
const RecordId = Type.Object({ id: Type.String() });
const Overview = Type.Object({
  object: RecordId,
  definition: Type.String(),
  evidenceKey: Type.String(),
  dependencies: Type.Array(RecordId),
  usedBy: Type.Array(RecordId),
  notes: Type.Array(RecordId),
  changes: Type.Array(Type.String()),
  cached: Type.Boolean(),
});
async function arrange() {
  const fixture = await libraryFixture();
  cube.members.set("everyone", [
    {
      name: "orders.count",
      kind: "measure",
      shortTitle: "Order count",
      description: "Paid orders only.",
    },
  ]);
  cube.cubeMeta.set("orders", { sources: ["shopify_orders"] });
  const call = async (who: string, name: string, input: object, days = 0) =>
    fixture.call(who, name, input, {
      cube: cube.cube,
      now: () => new Date(Date.parse(NOW) + days * 86400000),
    });
  const inspect = async (who: string, home: string, days = 0) =>
    answer(Overview, await call(who, "note.overview", { id: home }, days));
  return { call, inspect };
}
it("traces an authorised card to its dataset, metric, governed definition and upstream source and back, with no query or AI call", async () => {
  const { call, inspect } = await arrange();
  const first = await inspect("sam", id);
  expect(first.definition).toContain("Order count");
  expect(first.dependencies.map((o) => o.id)).toContain("dataset:sales:totals");
  expect(first.dependencies).toContainEqual<unknown>(
    expect.objectContaining({ id: metric, definition: "Paid orders only." }),
  );
  expect(first.dependencies.map((o) => o.id)).toContain("source:shopify_orders");
  expect((await inspect("sam", "source:shopify_orders")).usedBy.map((o) => o.id)).toContain(metric);
  expect((await inspect("sam", metric)).usedBy.map((o) => o.id)).toContain("dataset:sales:totals");
  expect((await inspect("sam", "dataset:sales:totals")).usedBy.map((o) => o.id)).toContain(id);
  expect(first.cached).toBe(false);
  expect(await inspect("sam", id)).toMatchObject({ evidenceKey: first.evidenceKey, cached: true });
  expect(await call("ana", "note.overview", target)).toMatchObject({ ok: false });
  expect(JSON.stringify(await inspect("ana", metric))).not.toContain("dataset:sales");
  expect(cube.queries).toEqual([]);
});
it("caches only an identical view, links decisions to their sources and drops prior evidence on expiry, edits, or group loss", async () => {
  const { call, inspect } = await arrange();
  const input = decision(metric, "Counting orders");
  const note = answer(NoteDetail, await call("omar", "note.save", input));
  await call("omar", "note.verify", {
    id: note.id,
    version: 1,
    evidence: "Approved policy",
    days: 7,
  });
  const first = await inspect("sam", id);
  expect(first.notes).toMatchObject([
    { id: note.id, home: metric, type: "Decision", status: "Verified" },
  ]);
  const privateNote = answer(
    NoteDetail,
    await call("li", "note.save", decision("personal", "Secret plan")),
  );
  await call("li", "note.link", { from: privateNote.id, to: id });
  expect(await inspect("sam", id)).toMatchObject({ cached: true, evidenceKey: first.evidenceKey });
  expect(JSON.stringify(await inspect("sam", id))).not.toContain("Secret plan");
  const stale = await inspect("sam", id, 7);
  expect(stale.notes).toMatchObject([{ status: "Stale" }]);
  expect(stale.evidenceKey).not.toBe(first.evidenceKey);
  expect(stale.cached).toBe(false);
  await call(
    "omar",
    "note.save",
    { ...input, id: note.id, version: 2, body: "Edited wording." },
    7,
  );
  const next = await inspect("sam", id, 7);
  expect(next.notes).toMatchObject([{ status: "Unverified", body: "Edited wording." }]);
  expect(next.changes.join(" ")).toContain("Counting orders");
  cube.members.set("everyone", []);
  expect(JSON.stringify(await inspect("sam", id, 7))).not.toContain("Edited wording");
  expect(await call("sam", "note.overview", { id: metric })).toMatchObject({ ok: false });
  expect(
    await call("li", "app.set", { app: "sales", visibility: "restricted", groups: [] }),
  ).toMatchObject({ ok: true });
  expect(await call("sam", "note.overview", target)).toMatchObject({ ok: false });
});
it("refreshes a component on a relevant edit and ignores unrelated personal notes", async () => {
  const { call, inspect } = await arrange();
  const before = await inspect("li", id);
  await call("li", "note.save", decision("personal"));
  expect((await inspect("li", id)).cached).toBe(true);
  await call("li", "app.set", { app: "sales", title: "Weekly revenue" });
  const after = await inspect("li", id);
  expect(after.evidenceKey).not.toBe(before.evidenceKey);
  expect(after.changes.length).toBeGreaterThan(0);
  expect(after.cached).toBe(false);
});
