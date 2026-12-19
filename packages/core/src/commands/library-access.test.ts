import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { changeLibrary } from "../library/db.ts";
import { notes } from "../notes/records.ts";
import { NoteDetail } from "../notes/schema.ts";
import { decision } from "../test/context-notes.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { ACCESS, SALES } from "./client-repo.ts";

const fake = salesCube();
const access = `${ACCESS.replace(
  "finance: Margins",
  "finance: { about: Margins, scopes: [profitability] }",
)}scopes: { profitability: Margins }\n`;

it("uses scopes as well as groups for metric notes, including after revocation", async () => {
  const { call, as } = await libraryFixture();
  fake.members.set("everyone", []);
  fake.members.set("finance", []);
  fake.members.set("profitability", [
    { name: "orders.count", kind: "measure", shortTitle: "Count by scope" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  const viaGroup = findPerson(access, "sam@acme.com");
  const actor = { cube: fake.cube, person: viaGroup };
  const removed = { ...actor, person: as("sam").person };
  const metric = { id: "metric:orders.count" };
  expect(await call("sam", "note.overview", metric, actor)).toMatchObject({
    result: { object: { title: "Count by scope" } },
  });
  expect(await call("sam", "note.overview", metric, removed)).toMatchObject({ ok: false });
});

it("checks component requirements again on preserved notes even after the app is gone", async () => {
  const { call, repoDir } = await libraryFixture();
  const app = SALES.replace("id: orders,", "id: orders, requires: [profitability],");
  await writeFile(join(repoDir, "access.yaml"), access);
  await writeFile(join(repoDir, "apps", "sales", "app.yaml"), app);
  const writer = { person: findPerson(access, "li@acme.com") };
  const reader = { person: findPerson(access, "sam@acme.com") };
  const row = answer(
    NoteDetail,
    await call("li", "note.save", decision("component:sales:orders"), writer),
  );
  const owner = answer(NoteDetail, await call("li", "note.save", decision("personal"), writer));
  expect(await call("li", "note.link", { from: owner.id, to: row.id }, writer)).toMatchObject({
    ok: true,
  });
  const key = { id: row.id };
  expect(await call("sam", "note.get", key, reader)).toMatchObject({ ok: true });
  expect(await call("li", "app.remove", { app: "sales", confirm: true }, writer)).toMatchObject({
    ok: true,
  });
  expect(await call("sam", "note.get", key, reader)).toMatchObject({ result: { preserved: true } });
  await writeFile(join(repoDir, "access.yaml"), ACCESS);
  expect(await call("sam", "note.get", key)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("leaves notes on retired catalogue items stored without exposing them as workspace notes", async () => {
  const { as, call } = await libraryFixture();
  const ctx = as("li");
  for (const home of ["question:old", "started:old"]) {
    const saved = answer(NoteDetail, await call("li", "note.save", decision("personal")));
    const record = notes.find(ctx, saved.id);
    if (!record) {
      throw new Error("Missing saved note");
    }
    const legacy = { ...record, current: { ...record.current, home } };
    changeLibrary(ctx, (db) => {
      notes.put(db, saved.id, legacy);
    });
    for (const person of ["li", "maya", "sam"]) {
      expect(await call(person, "note.get", { id: saved.id })).toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
      expect(await call(person, "note.list")).toMatchObject({ result: { notes: [] } });
      expect(await call(person, "note.export")).toMatchObject({ result: { markdown: "" } });
    }
    expect(notes.find(ctx, saved.id)).toEqual(legacy);
  }
});
