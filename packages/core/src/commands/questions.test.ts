import { expect, it } from "bun:test";
import Type from "typebox";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { decision } from "../test/context-notes.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { Catalogue, Listing } from "../discover/schema.ts";
import { NoteDetail } from "../notes/schema.ts";

const target = { id: "question:orders" };
const input = {
  text: "How did order counts change?",
  requires: ["orders.count"],
  intendedAudience: "Marketing",
};
const access = { people: [], groups: ["marketing"], workspace: false };
const Summary = Type.Object({
  id: Type.String(),
  version: Type.Number(),
  ready: Type.Boolean(),
  text: Type.String(),
});
const ready = [
  { name: "orders.count", kind: "measure", shortTitle: "Orders" },
  { name: "orders.ordered_at", kind: "dimension", shortTitle: "Order date", type: "time" },
] as const;
const db = salesCube();
async function setup() {
  const { call } = await libraryFixture();
  db.members.set("marketing", []);
  db.members.set("everyone", []);
  db.members.set("finance", [...ready]);
  const run = async (who: string, command: string, args: object = {}) =>
    call(who, command, args, { cube: db.cube });
  return { run };
}
it("checks the actual person's data immediately before handing a gallery question to chat, installing nothing", async () => {
  const { run } = await setup();
  expect(answer(Listing, await run("sam", "catalogue.get", target))).toMatchObject({
    ready: true,
    action: "Ask in chat",
  });
  const start = { ...target, version: 1 };
  expect(answer(Summary, await run("sam", "question.get", target)).ready).toBe(true);
  expect(
    answer(Type.Object({ text: Type.String() }), await run("sam", "question.ask", start)).text,
  ).toMatch(/orders/iu);
  const denied = await run("ana", "question.ask", start);
  expect(denied.ok ? undefined : denied.error.message).toMatch(/access|developer/iu);
  db.members.set("finance", []);
  expect(await run("sam", "question.ask", start)).toMatchObject({ ok: false });
  const missing = answer(Listing, await run("sam", "catalogue.get", target));
  expect(missing.ready).toBe(false);
  expect(missing.prompt).toBeUndefined();
  expect(
    answer(
      Catalogue,
      await run("sam", "catalogue.list", { library: "Mine", category: "Questions" }),
    ),
  ).toEqual([]);
  expect(db.queries).toHaveLength(0);
});
it("creates a strictly private question, validates data, and shares wording and object notes without granting access", async () => {
  const { run } = await setup();
  expect(await run("ana", "question.create", input)).toMatchObject({ ok: false });
  expect(await run("sam", "question.create", { ...input, answer: "Private total" })).toMatchObject({
    ok: false,
  });
  const first = answer(Summary, await run("sam", "question.create", input));
  const id = first.id;
  const note = answer(NoteDetail, await run("sam", "note.save", decision(id)));
  expect(await run("maya", "question.get", { id })).toMatchObject({ ok: false });
  expect(await run("ana", "note.get", { id: note.id })).toMatchObject({ ok: false });
  expect(
    answer(
      Catalogue,
      await run("sam", "catalogue.list", { category: "Questions", library: "Mine" }),
    ),
  ).toMatchObject([{ id }]);
  expect(
    await run("sam", "question.share", {
      id,
      version: 1,
      audience: { ...access, groups: ["pii"] },
    }),
  ).toMatchObject({ ok: false });
  expect(
    await run("sam", "question.share", {
      id,
      version: 1,
      audience: { ...access, people: ["outsider@example.org"] },
    }),
  ).toMatchObject({ ok: false });
  const share = { id, version: 1, audience: access };
  expect(await run("sam", "question.share", share)).toMatchObject({
    ok: true,
    result: { version: 2 },
  });
  expect(await run("sam", "question.share", share)).toMatchObject({ ok: false });
  expect(
    answer(
      Catalogue,
      await run("ana", "catalogue.list", { library: "Shared with me", category: "Questions" }),
    ),
  ).toMatchObject([{ id, ready: false }]);
  const detail = await run("ana", "question.get", { id });
  expect(detail).toMatchObject({
    ok: true,
    result: { text: input.text, ready: false, canEdit: false },
  });
  expect(JSON.stringify(detail)).not.toContain("orders.count");
  expect(await run("ana", "note.get", { id: note.id })).toMatchObject({ ok: true });
  expect(await run("ana", "question.share", { ...share, version: 2 })).toMatchObject({ ok: false });
  expect(await run("ana", "question.ask", { id, version: 2 })).toMatchObject({ ok: false });
  db.members.set("marketing", [...ready]);
  expect(await run("ana", "question.ask", { id, version: 2 })).toMatchObject({
    ok: true,
    result: { text: input.text },
  });
  await run("ana", "catalogue.save", { id, saved: true });
  await run("sam", "question.share", { id, version: 2, audience: { ...access, groups: [] } });
  expect(await run("ana", "catalogue.get", { id })).toMatchObject({ ok: false });
  expect(await run("ana", "note.get", { id: note.id })).toMatchObject({ ok: false });
});
it("rejects unreviewed revisions and cleans up an owner's question including its exclusive notes", async () => {
  const { run } = await setup();
  const { id } = answer(Summary, await run("sam", "question.create", input));
  const note = answer(NoteDetail, await run("sam", "note.save", decision(id)));
  expect(
    await run("sam", "question.update", { ...input, text: "How many orders?", id, version: 1 }),
  ).toMatchObject({ ok: true, result: { version: 2 } });
  expect(await run("sam", "question.ask", { id, version: 1 })).toMatchObject({ ok: false });
  expect(await run("li", "question.remove", { id, version: 2 })).toMatchObject({ ok: false });
  expect(await run("sam", "question.remove", { id, version: 2 })).toMatchObject({ ok: true });
  expect(await run("sam", "note.get", { id: note.id })).toMatchObject({ ok: false });
});
