import { it, expect } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { decision } from "../test/context-notes.ts";
import { answer } from "../test/result.ts";
import { noteTypes, NoteDetail } from "../notes/schema.ts";
import { Checklist } from "../discover/collection-schema.ts";
import { Catalogue } from "../discover/schema.ts";

it("offers only the eight blank note types without copying an example's text or approval", async () => {
  const { call } = await libraryFixture();
  await call("maya", "note.save", decision("standalone", "Current decision"));
  const templates = answer(
    Catalogue,
    await call("sam", "catalogue.list", { category: "Context templates" }),
  );
  expect(templates.map((t) => t.title)).toEqual([...noteTypes]);
  for (const template of templates) {
    expect(template.path).toBe(`/context?note=new&type=${template.title}`);
    expect(JSON.stringify(await call("sam", "catalogue.get", { id: template.id }))).not.toMatch(
      /Current decision|Use the day|approvedBy|verifiedBy/i,
    );
  }
});

it("keeps a collection decision and its links private, with no progress or export side effects", async () => {
  const { call } = await libraryFixture();
  const start = async () =>
    answer(Checklist, await call("li", "collection.start", { id: "collection:stock" }));
  const first = await start();
  const list = answer(
    Checklist,
    await call("li", "collection.change", {
      id: first.id,
      version: 1,
      action: "Reuse",
      step: "template:cover",
      app: "sales",
    }),
  );
  const fields = decision(list.id, "Reorder threshold");
  const saved = answer(NoteDetail, await call("li", "note.save", fields));
  expect(saved.audience).toBe("Only you");
  expect(await call("li", "note.references", { id: list.id })).toMatchObject({
    result: { owned: [{ id: saved.id }], dependsOn: [{ id: "app:sales" }] },
  });
  const edge = { from: saved.id, to: "app:sales" };
  expect(await call("li", "note.link", edge)).toMatchObject({
    result: { links: [{ id: "app:sales" }] },
  });
  expect(await call("li", "note.references", { id: "app:sales" })).toMatchObject({
    result: { mentionedIn: [{ id: saved.id }], usedBy: [{ id: list.id }] },
  });
  for (const who of ["sam", "maya"]) {
    expect(await call(who, "note.references", { id: "app:sales" })).toMatchObject({
      result: { mentionedIn: [], usedBy: [] },
    });
    expect(await call(who, "note.get", { id: saved.id })).toMatchObject({ ok: false });
    expect(await call(who, "note.save", fields)).toMatchObject({ ok: false });
  }
  const edit = answer(
    NoteDetail,
    await call("li", "note.save", {
      ...fields,
      id: saved.id,
      version: 1,
      body: "Buy with ten days left.",
    }),
  );
  expect(
    await call("li", "note.verify", {
      id: edit.id,
      version: edit.version,
      evidence: "Checked at the weekly review.",
    }),
  ).toMatchObject({ result: { status: "Verified" } });
  expect(await call("li", "note.export")).toMatchObject({ result: { markdown: "" } });
  expect(await call("li", "note.list", { visibility: "Personal" })).toMatchObject({
    result: { notes: [{ id: edit.id }] },
  });
  expect(answer(Checklist, await call("li", "collection.get", { id: list.id }))).toEqual(list);
  const copy = await start();
  expect(copy.verified).toBe(0);
  expect(await call("li", "note.references", { id: copy.id })).toMatchObject({
    result: { owned: [], links: [], dependsOn: [] },
  });
});
it("keeps both audiences when a parent is deleted, purges exclusive notes and unlinks a deleted checklist", async () => {
  const { call } = await libraryFixture(true);
  const { id, version } = answer(
    Checklist,
    await call("li", "collection.start", { id: "collection:stock" }),
  );
  const appNote = answer(NoteDetail, await call("li", "note.save", decision()));
  const privateNote = answer(
    NoteDetail,
    await call("li", "note.save", decision(id, "Linked decision")),
  );
  const exclusive = answer(
    NoteDetail,
    await call("li", "note.save", decision(id, "Only in the checklist")),
  );
  await call("li", "note.link", { from: id, to: appNote.id });
  await call("li", "note.link", { from: "app:sales", to: privateNote.id });
  expect(await call("sam", "note.get", { id: appNote.id })).toMatchObject({ ok: true });
  expect(await call("sam", "note.get", { id: privateNote.id })).toMatchObject({ ok: false });
  const parent = answer(
    NoteDetail,
    await call("li", "note.save", decision("personal", "Independent")),
  );
  await call("li", "note.link", { from: parent.id, to: privateNote.id });
  expect(await call("li", "app.remove", { app: "sales", confirm: true })).toMatchObject({
    ok: true,
  });
  expect(await call("li", "note.get", { id: appNote.id })).toMatchObject({
    result: { home: "standalone", preserved: true },
  });
  expect(await call("ana", "note.get", { id: appNote.id })).toMatchObject({ ok: false });
  expect(await call("maya", "collection.remove", { id, version })).toMatchObject({ ok: false });
  expect(await call("li", "collection.remove", { id, version })).toMatchObject({ ok: true });
  expect(await call("li", "note.get", { id: exclusive.id })).toMatchObject({ ok: false });
  expect(await call("li", "note.get", { id: privateNote.id })).toMatchObject({
    result: { home: "standalone", preserved: true },
  });
  expect(await call("maya", "note.get", { id: privateNote.id })).toMatchObject({ ok: false });
  expect(JSON.stringify(await call("li", "note.export"))).not.toContain("Linked decision");
  expect(await call("li", "note.references", { id: appNote.id })).toMatchObject({
    result: { mentionedIn: [] },
  });
});

it("never reactivates stale evidence when a changed checklist is deleted", async () => {
  const { call } = await libraryFixture();
  const list = answer(Checklist, await call("li", "collection.start", { id: "collection:stock" }));
  const { id, version } = answer(
    NoteDetail,
    await call("li", "note.save", {
      ...decision(list.id),
      onChange: true,
    }),
  );
  const checked = answer(
    NoteDetail,
    await call("li", "note.verify", {
      id,
      version,
      evidence: "Checked the selected steps.",
    }),
  );
  expect(checked.status).toBe("Verified");
  expect(await call("li", "note.link", { from: "app:sales", to: id })).toMatchObject({ ok: true });
  const changed = answer(
    Checklist,
    await call("li", "collection.change", {
      id: list.id,
      version: list.version,
      step: "example:buy",
      action: "Skip",
    }),
  );
  const read = async () => answer(NoteDetail, await call("li", "note.get", { id }));
  expect((await read()).status).toBe("Stale");
  expect(
    await call("li", "collection.remove", { id: list.id, version: changed.version }),
  ).toMatchObject({ ok: true });
  const kept = await read();
  expect(kept).toMatchObject({ status: "Stale", checks: checked.checks, preserved: true });
  const lookup = await call("li", "note.resolve", { text: `@${id}` });
  expect(lookup).toMatchObject({ result: [{ id, status: "Stale" }] });
  expect(JSON.stringify(lookup)).not.toContain(checked.body);
  expect(
    await call("li", "note.verify", {
      id,
      version: kept.version,
      evidence: "Confirmed independently after the change.",
    }),
  ).toMatchObject({ result: { status: "Verified" } });
});
