import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { decision, addRoutine } from "../test/context-notes.ts";
import { NoteDetail } from "../notes/schema.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { fixtureRepo, NOW } from "./client-repo.ts";

const fake = salesCube();
const app = "sales",
  home = "app:sales",
  component = "component:sales:orders";
const missing = { ok: false, error: { code: "not_found" } };
const note = { ...decision(home), onChange: true };
const by = (id: string, version = 1) => ({ id, version });
it("uses object permissions for owned notes and both ends of links, including search, counts and exports after a revocation", async () => {
  const { call } = await libraryFixture();
  const own = answer(NoteDetail, await call("li", "note.save", note));
  const kid = answer(
    NoteDetail,
    await call("li", "note.save", decision(component, "Counting orders")),
  );
  expect(await call("sam", "note.save", note)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  expect(await call("ana", "note.save", note)).toMatchObject(missing);
  const privateNote = answer(
    NoteDetail,
    await call("sam", "note.save", decision("personal", "Secret note")),
  );
  const link = { from: privateNote.id, to: home };
  expect(await call("sam", "note.link", link)).toMatchObject({ ok: true });
  expect(await call("sam", "note.references", { id: home })).toMatchObject({
    ok: true,
    result: { owned: [{ id: own.id }], mentionedIn: [{ id: privateNote.id }] },
  });
  expect(await call("li", "note.references", { id: home })).toMatchObject({
    ok: true,
    result: { mentionedIn: [] },
  });
  expect(await call("sam", "note.references", { id: privateNote.id })).toMatchObject({
    ok: true,
    result: { links: [{ id: home }] },
  });
  expect(await call("li", "note.link", { from: home, to: privateNote.id })).toMatchObject(missing);
  expect(await call("sam", "note.references", { id: component })).toMatchObject({
    ok: true,
    result: { owned: [{ id: kid.id }], dependsOn: [{ id: "dataset:sales:totals" }] },
  });
  expect(await call("sam", "note.references", { id: "dataset:sales:totals" })).toMatchObject({
    ok: true,
    result: { usedBy: [{ id: component }] },
  });
  expect(
    await call("li", "app.set", { app, visibility: "restricted", groups: [] }, { cube: fake.cube }),
  ).toMatchObject({ ok: true });
  for (const id of [own.id, kid.id]) {
    expect(await call("sam", "note.get", { id })).toMatchObject(missing);
    expect(await call("sam", "note.export", { id })).toMatchObject(missing);
  }
  expect(await call("sam", "note.list", { visibility: "Shared" })).toMatchObject({
    ok: true,
    result: { notes: [] },
  });
  expect(await call("sam", "note.references", { id: home })).toMatchObject(missing);
  expect(await call("sam", "note.references", { id: privateNote.id })).toMatchObject({
    ok: true,
    result: { links: [] },
  });
  expect(
    await call(
      "li",
      "app.set",
      { app, visibility: "restricted", groups: ["finance"] },
      { cube: fake.cube },
    ),
  ).toMatchObject({ ok: true });
  expect(await call("sam", "note.get", { id: own.id })).toMatchObject({ ok: true });
  expect(await call("sam", "note.remove", by(privateNote.id))).toMatchObject({ ok: true });
  expect(await call("sam", "note.references", { id: home })).toMatchObject({
    ok: true,
    result: { mentionedIn: [] },
  });
});
it("survives rename, invalidates opted-in evidence on the first cosmetic change, and copies cleanly", async () => {
  const { call } = await libraryFixture();
  const { id } = answer(NoteDetail, await call("li", "note.save", note));
  const checked = answer(
    NoteDetail,
    await call("li", "note.verify", { ...by(id), evidence: "Compared payouts" }),
  );
  expect(checked.status).toBe("Verified");
  for (const title of ["Weekly Trading", "Weekly sales"]) {
    expect(await call("li", "app.set", { app, title })).toMatchObject({ ok: true });
    expect(await call("li", "note.get", { id })).toMatchObject({
      ok: true,
      result: { id, home, homeTitle: title, status: "Stale" },
    });
  }
  expect(
    await call("li", "app.copy", { from: app, app: "another", title: "Independent" }),
  ).toMatchObject({ ok: true });
  expect(await call("li", "note.references", { id: "app:another" })).toMatchObject({
    ok: true,
    result: { owned: [], links: [], mentionedIn: [] },
  });
});
it("archives without resetting deadlines or reactivating expired evidence", async () => {
  const { call } = await libraryFixture();
  const { id } = answer(NoteDetail, await call("li", "note.save", note));
  const checked = answer(
    NoteDetail,
    await call("li", "note.verify", { ...by(id), days: 7, evidence: "Checked bank" }),
  );
  const after = (days: number) => ({ now: () => new Date(Date.parse(NOW) + days * 86400000) });
  for (const days of [3, 8]) {
    expect(await call("li", "app.set", { app, archived: true })).toMatchObject({ ok: true });
    expect(await call("li", "note.get", { id })).toMatchObject(missing);
    expect(await call("li", "note.list", {})).toMatchObject({ ok: true, result: { notes: [] } });
    expect(await call("li", "app.set", { app, archived: false }, after(days))).toMatchObject({
      ok: true,
    });
    expect(await call("li", "note.get", { id }, after(days))).toMatchObject({
      ok: true,
      result: { checks: checked.checks, status: days > 7 ? "Stale" : "Verified" },
    });
  }
});
it("deletes exclusive notes and preserves the actual decision with its old access, review flag and evidence even for a routine-only reader", async () => {
  const f = await libraryFixture(true);
  const { call } = f;
  const routine = await addRoutine(f, "ana");
  const one = answer(NoteDetail, await call("li", "note.save", decision(component, "Exclusive")));
  const decision1 = answer(NoteDetail, await call("li", "note.save", decision()));
  const { id } = decision1;
  await call("li", "note.save", { ...decision(), ...by(id), body: "Use the settlement date." });
  const checked = answer(
    NoteDetail,
    await call("li", "note.verify", { ...by(id, 2), evidence: "Matched payouts" }),
  );
  const other = answer(
    NoteDetail,
    await call("li", "note.save", decision("personal", "Unrelated prose")),
  );
  await call("li", "note.link", { from: other.id, to: component });
  // Give the routine owner access to the app only while making the reference.
  const both = { person: { ...f.as("ana").person, groups: ["everyone", "finance", "marketing"] } };
  expect(await call("ana", "note.link", { from: routine, to: id }, both)).toMatchObject({
    ok: true,
  });
  expect(await call("ana", "note.references", { id: routine })).toMatchObject({
    ok: true,
    result: { links: [] },
  });
  expect(await call("sam", "app.remove", { app, confirm: true })).toMatchObject({ ok: false });
  expect(await call("li", "app.remove", { app, confirm: true })).toMatchObject({ ok: true });
  expect(await call("li", "note.get", { id: one.id })).toMatchObject(missing);
  expect(await call("li", "note.references", { id: other.id })).toMatchObject({
    ok: true,
    result: { links: [] },
  });
  expect(await call("li", "note.get", { id: other.id })).toMatchObject({
    ok: true,
    result: { body: other.body },
  });
  expect(await call("sam", "note.get", { id })).toMatchObject({
    ok: true,
    result: {
      id,
      home: "standalone",
      history: checked.history,
      checks: checked.checks,
      status: "Verified",
    },
  });
  expect(answer(NoteDetail, await call("sam", "note.get", { id })).reviewReason).toMatch(
    /deleted/iu,
  );
  expect(await call("ana", "note.get", { id })).toMatchObject(missing);
  expect(await call("ana", "note.export")).toMatchObject({ ok: true, result: { markdown: "" } });
  expect(await call("ana", "note.references", { id: routine })).toMatchObject({
    ok: true,
    result: { links: [] },
  });
  expect(await call("li", "app.create", { app, title: "Reused name" })).toMatchObject({ ok: true });
  expect(await call("li", "note.references", { id: home })).toMatchObject({
    ok: true,
    result: { owned: [], mentionedIn: [] },
  });
  expect(await call("li", "note.remove", by(id, checked.version + 1))).toMatchObject({ ok: true });
  expect(await call("ana", "note.references", { id: routine })).toMatchObject({
    ok: true,
    result: { links: [] },
  });
});
it("refuses deletion of an app a hub still uses and an app with an unpublished draft", async () => {
  const { call, repoDir } = await libraryFixture();
  const edit = await call("li", "app.edit", {
    app,
    ops: [{ op: "component.update", id: "orders", set: { title: "Open orders" } }],
  });
  expect(edit).toMatchObject({ ok: true });
  expect(await call("li", "app.remove", { app, confirm: true })).toMatchObject({
    ok: false,
    error: {
      code: "conflict",
      message: "Publish or discard this app’s draft before deleting the app.",
    },
  });
  expect(await call("li", "app.discard", { app, version: 1 })).toMatchObject({ ok: true });
  await mkdir(join(repoDir, "hubs"));
  await writeFile(join(repoDir, "hubs", "sales.yaml"), "id: sales\ntitle: Sales\napps: [sales]\n");
  expect(await call("li", "app.remove", { app, confirm: true })).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await call("li", "app.remove", { app })).toMatchObject({ ok: false });
});
it("removes a discarded draft's private notes and clears deleted routine and component links", async () => {
  const f = await libraryFixture(true);
  const { call } = f;
  const routine = await addRoutine(f);
  const r = answer(NoteDetail, await call("li", "note.save", decision(routine)));
  const child = answer(NoteDetail, await call("li", "note.save", decision(component)));
  await call("li", "note.link", { from: routine, to: child.id });
  expect(await call("li", "routine.remove", { id: "mondays" })).toMatchObject({ ok: true });
  expect(await call("li", "note.get", { id: r.id })).toMatchObject(missing);
  expect(await call("li", "note.references", { id: child.id })).toMatchObject({
    ok: true,
    result: { mentionedIn: [] },
  });
  expect(
    await call("li", "app.copy", { from: app, app: "temporary", title: "Temp" }),
  ).toMatchObject({ ok: true });
  const own = answer(NoteDetail, await call("li", "note.save", decision("app:temporary")));
  expect(await call("li", "app.discard", { app: "temporary", version: 1 })).toMatchObject({
    ok: true,
  });
  expect(await call("li", "note.get", { id: own.id })).toMatchObject(missing);
  expect(
    await call("li", "app.edit", { app, ops: [{ op: "component.remove", id: "orders" }] }),
  ).toMatchObject({ ok: true });
  expect(await call("sam", "note.get", { id: child.id })).toMatchObject({ ok: true });
  expect(await call("li", "app.publish", { app, version: 1 }, { cube: fake.cube })).toMatchObject({
    ok: true,
  });
  expect(await call("li", "note.get", { id: child.id })).toMatchObject(missing);
});
it("does not revive a hub or brand skill’s notes after removing and recreating it", async () => {
  const { call, repoDir } = await libraryFixture();
  await mkdir(join(repoDir, "hubs"));
  const file = join(repoDir, "hubs", "briefing.yaml");
  const yaml = "id: briefing\ntitle: Briefing\napps: [sales]\n";
  await writeFile(file, yaml);
  const skill = "refund-check";
  const publish = async () =>
    call("maya", "skill.publish", {
      skill,
      text: "---\nname: refund-check\ndescription: Check refund timing.\n---\nCompare the dates of refunds.",
    });
  expect(await publish()).toMatchObject({ ok: true });
  const h = answer(NoteDetail, await call("li", "note.save", decision("hub:briefing")));
  const s = answer(NoteDetail, await call("maya", "note.save", decision(`skill:${skill}`)));
  expect(await call("li", "hub.remove", { hub: "briefing" })).toMatchObject({ ok: true });
  expect(await call("maya", "skill.remove", { skill })).toMatchObject({ ok: true });
  await mkdir(join(repoDir, "hubs"), { recursive: true });
  await writeFile(file, yaml);
  expect(await publish()).toMatchObject({ ok: true });
  for (const id of [s.id, h.id]) {
    expect(await call("maya", "note.get", { id })).toMatchObject(missing);
  }
});
it("rechecks a published app’s evidence when a change goes live, keeping unreleased edits out of a reader’s view", async () => {
  const { call } = await libraryFixture(true);
  const { id } = answer(NoteDetail, await call("li", "note.save", note));
  expect(
    await call("li", "note.verify", { id, version: 1, evidence: "Settlement report" }),
  ).toMatchObject({ ok: true });
  const read = async () => answer(NoteDetail, await call("sam", "note.get", { id }));
  const original = await read();
  const change = async () =>
    call("li", "app.edit", {
      app,
      ops: [{ op: "component.update", id: "orders", set: { title: "Orders this week" } }],
    });
  expect(await change()).toMatchObject({ ok: true });
  expect(await read()).toEqual(original);
  expect(await call("li", "app.discard", { app, version: 1 })).toMatchObject({ ok: true });
  expect(await read()).toEqual(original);
  expect(await change()).toMatchObject({ ok: true });
  expect(await call("li", "app.publish", { app }, { cube: fake.cube })).toMatchObject({ ok: true });
  expect(await read()).toMatchObject({ status: "Stale" });
});

it("keeps model decisions with the setup and invalidates them when a definition changes", async () => {
  const { call } = await libraryFixture();
  const repoDir = await fixtureRepo();
  const ctx = { repoDir };
  const input = { ...decision("model:shopify-sales"), onChange: true };
  expect(await call("sam", "note.save", input, ctx)).toMatchObject({ ok: false });
  const saved = answer(NoteDetail, await call("omar", "note.save", input, ctx));
  const check = { id: saved.id, version: saved.version, evidence: "Checked with Finance." };
  expect(await call("omar", "note.verify", check, ctx)).toMatchObject({
    ok: true,
    result: { status: "Verified" },
  });
  await appendFile(join(repoDir, "model/cubes/sales.yml"), "\n# brand changed defaults\n");
  expect(await call("sam", "note.get", { id: saved.id }, ctx)).toMatchObject({
    ok: true,
    result: { status: "Stale", canEdit: false },
  });
});
