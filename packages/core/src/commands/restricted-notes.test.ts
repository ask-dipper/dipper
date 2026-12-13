import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it, expect } from "bun:test";
import { SALES } from "./client-repo.ts";
import { libraryFixture } from "../test/library.ts";
import { decision } from "../test/context-notes.ts";
import { answer } from "../test/result.ts";
import { NoteDetail } from "../notes/schema.ts";

const component = "component:sales:orders";
const dashboard = "app:sales";
const missing = { ok: false, error: { code: "not_found" } };
const input = { app: "sales", confirm: true };
async function restricted() {
  const f = await libraryFixture();
  const folder = join(f.repoDir, "apps", "sales");
  async function install(text: string) {
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "app.yaml"), text);
  }
  await install(
    SALES.replace("id: orders,", "id: orders, requires: [marketing], title: Locked chart,"),
  );
  const target = decision(component, "Sensitive decision");
  const note = answer(NoteDetail, await f.call("omar", "note.save", target));
  return { ...f, install, note, target };
}

it("honours additional component requirements on every projection even for app editors and admins", async () => {
  const { call, note, target } = await restricted();
  for (const who of ["sam", "li", "maya"]) {
    for (const [command, arg] of [
      ["note.homes", {}],
      ["note.overview", { id: dashboard }],
      ["note.references", { id: dashboard }],
      ["note.list", {}],
      ["note.health", {}],
      ["note.mentions", {}],
      ["note.resolve", { text: `@${component}` }],
    ] as const) {
      const reply = await call(who, command, arg);
      expect(reply.ok).toBe(true);
      expect(JSON.stringify(reply)).not.toMatch(
        /Locked chart|Sensitive decision|component:sales:orders/u,
      );
    }
    expect(await call(who, "note.get", { id: note.id })).toMatchObject(missing);
    expect(await call(who, "note.save", target)).toMatchObject(missing);
  }
  expect(await call("omar", "note.overview", { id: component })).toMatchObject({
    result: { object: { title: "Locked chart" }, notes: [{ id: note.id }] },
  });
});

it("keeps a linked decision restricted to former component readers after deletion and rechecks current scopes", async () => {
  const { call, as, note } = await restricted();
  const from = answer(NoteDetail, await call("omar", "note.save", decision("personal")));
  expect(await call("omar", "note.link", { from: from.id, to: note.id })).toMatchObject({
    ok: true,
  });
  expect(await call("li", "app.remove", input)).toMatchObject({ ok: true });
  expect(await call("omar", "note.get", { id: note.id })).toMatchObject({
    result: { preserved: true },
  });
  const person = { ...as("omar").person, groups: ["everyone", "finance"] };
  expect(await call("omar", "note.get", { id: note.id }, { person })).toMatchObject(missing);
  expect(await call("li", "note.get", { id: note.id })).toMatchObject(missing);
  const added = { ...as("li").person, groups: ["everyone", "marketing", "finance"] };
  expect(await call("li", "note.get", { id: note.id }, { person: added })).toMatchObject(missing);
});

it("never widens old revisions when a note moved elsewhere and an app with the old ID returns", async () => {
  const { call, install, note } = await restricted();
  const move = {
    ...decision("standalone", "Shared report"),
    body: "A separate report.",
    id: note.id,
    version: 1,
    confirmMove: true,
  };
  expect(await call("omar", "note.save", move)).toMatchObject({ ok: true });
  expect(await call("li", "app.remove", input)).toMatchObject({ ok: true });
  await install(SALES);
  expect(await call("sam", "note.get", { id: note.id })).toMatchObject({
    result: { body: move.body, history: [] },
  });
  expect(await call("omar", "note.get", { id: note.id })).toMatchObject({
    result: { history: [{ title: note.title }] },
  });
});

async function preserved(home: "hub:briefing" | "skill:refund-check") {
  const fixture = await libraryFixture();
  const { call } = fixture;
  const skill = "refund-check";
  const hub = "briefing";
  const hubNote = home === "hub:briefing";
  const create = hubNote
    ? await call("omar", "hub.save", { id: hub, title: "Briefing", apps: ["sales"] })
    : await call("omar", "skill.publish", {
        skill,
        text: "---\nname: refund-check\ndescription: Review refunds.\naccess: { groups: [finance] }\n---\nCompare refund dates.",
      });
  expect(create).toMatchObject({ ok: true });
  const note = answer(NoteDetail, await call("omar", "note.save", decision(home)));
  const from = answer(NoteDetail, await call("omar", "note.save", decision("personal")));
  expect(await call("omar", "note.link", { from: from.id, to: note.id })).toMatchObject({
    ok: true,
  });
  const remove = hubNote
    ? await call("omar", "hub.remove", { hub })
    : await call("omar", "skill.remove", { skill });
  expect(remove).toMatchObject({ ok: true });
  return { ...fixture, id: note.id };
}

for (const home of ["hub:briefing", "skill:refund-check"] as const) {
  it(`rechecks membership for a surviving decision on the removed ${home}`, async () => {
    const { id, as, call } = await preserved(home);
    expect(await call("sam", "note.get", { id })).toMatchObject({
      result: { preserved: true, canEdit: false },
    });
    const person = { ...as("sam").person, groups: ["everyone", "marketing"] };
    expect(await call("sam", "note.get", { id }, { person })).toMatchObject(missing);
    expect(await call("sam", "note.resolve", { text: "refunds" }, { person })).toMatchObject({
      result: [],
    });
  });

  it(`rechecks editorial rights on a preserved decision from ${home}`, async () => {
    const { id, as, call } = await preserved(home);
    const person = { ...as("omar").person, role: "viewer" as const };
    expect(await call("omar", "note.get", { id })).toMatchObject({
      result: { preserved: true, canEdit: true },
    });
    expect(await call("omar", "note.get", { id }, { person })).toMatchObject({
      result: { preserved: true, canEdit: false },
    });
    expect(
      await call(
        "omar",
        "note.verify",
        { id, version: 2, evidence: "No longer an editor." },
        { person },
      ),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
}
