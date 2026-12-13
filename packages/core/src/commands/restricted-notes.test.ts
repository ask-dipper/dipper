import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it, expect } from "bun:test";
import { SALES } from "./client-repo.ts";
import { libraryFixture } from "../test/library.ts";
import { decision } from "../test/context-notes.ts";
import { answer } from "../test/result.ts";
import { NoteDetail } from "../notes/schema.ts";

const component = "component:sales:orders";
const id = "app:sales";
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
      ["note.overview", { id }],
      ["note.references", { id }],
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
