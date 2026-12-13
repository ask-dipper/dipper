import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import Type from "typebox";
import { expect, it } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { NOW } from "./client-repo.ts";
const fake = salesCube();
const key = Type.Object({ id: Type.String(), version: Type.Integer() });
const lead = {
  topic: "Refunds",
  next: "Compare processing dates",
  date: "2026-11-13",
  evidence: ["app:sales"],
};
const conversation = "investigation";
const chat = {
  surface: { name: "chat" },
  origin: { conversation },
  conversations: async () => Promise.resolve([{ id: conversation, createdAt: NOW }]),
} as const;
const web = {
  surface: { name: "web", via: "session" },
  conversations: chat.conversations,
} as const;
function stored(dir: string) {
  const db = new DatabaseSync(join(dir, "library.sqlite"), { readOnly: true });
  try {
    return db.prepare("SELECT body FROM records WHERE domain='working'").all();
  } finally {
    db.close();
  }
}
it("keeps a private lead out of notes, search, shared conclusions and preferences", async () => {
  const { call, libraryDir } = await libraryFixture();
  const selection = answer(key, await call("sam", "working.save", lead, chat));
  expect(await call("sam", "working.list", {}, web)).toMatchObject({
    result: [
      {
        ...selection,
        conversation,
        createdAt: NOW,
        expiresAt: "2026-11-25T14:00:00.000Z",
        evidence: [{ id: "app:sales", title: "Weekly sales" }],
      },
    ],
  });
  expect(await call("sam", "working.resume", { topic: "Refunds" }, chat)).toMatchObject({
    result: { ...selection, topic: "Refunds", date: lead.date },
  });
  expect(await call("sam", "note.resolve", { text: "Refunds" }, web)).toMatchObject({ result: [] });
  expect(await call("sam", "note.list", {}, web)).toMatchObject({ result: { notes: [] } });
  for (const who of ["li", "maya", "omar"]) {
    expect(await call(who, "working.list", {}, web)).toMatchObject({ result: [] });
    for (const command of ["working.resume", "working.remove"]) {
      expect(await call(who, command, selection, web)).toMatchObject({ ok: false });
    }
    expect(await call(who, "working.edit", { ...selection, next: lead.next }, web)).toMatchObject({
      ok: false,
    });
  }
  expect(await call("sam", "working.save", lead, web)).toMatchObject({ ok: false });
  for (const extra of [
    { body: "Always prefer this." },
    { next: "Publish our conclusion" },
    { conversation: "foo" },
    { date: "2026-02-29" },
    { evidence: ["app:unknown"] },
    { evidence: [] },
  ]) {
    expect(await call("sam", "working.save", { ...lead, ...extra }, chat)).toMatchObject({
      ok: false,
    });
  }
  expect(stored(libraryDir)).toHaveLength(1);
  expect(JSON.stringify(stored(libraryDir))).not.toContain("Weekly sales");
});
it("edits the next check without extending its seven days, including the last millisecond", async () => {
  const { call, libraryDir } = await libraryFixture();
  const first = answer(key, await call("sam", "working.save", lead, chat));
  const at = (ms: number) => ({ ...web, now: () => new Date(Date.parse(NOW) + ms) });
  const week = 7 * 86400000;
  const last = at(week - 1);
  const next = "Reconcile totals";
  const second = answer(
    key,
    await call("sam", "working.edit", { ...first, next, date: "2026-11-12" }, last),
  );
  expect(second.version).toBe(2);
  expect(await call("sam", "working.resume", first, last)).toMatchObject({ ok: false });
  expect(await call("sam", "working.resume", second, last)).toMatchObject({
    result: { next, expiresAt: "2026-11-25T14:00:00.000Z" },
  });
  expect(await call("sam", "working.resume", second, at(week))).toMatchObject({ ok: false });
  expect(await call("sam", "working.list", {}, at(week))).toMatchObject({ result: [] });
  expect(stored(libraryDir)).toEqual([]);
});
it("rechecks every source and the original conversation, and cannot reopen a deleted lead", async () => {
  const { call, libraryDir } = await libraryFixture();
  const selection = answer(key, await call("sam", "working.save", lead, chat));
  const gone = { ...web, conversations: async () => Promise.resolve([]) };
  expect(await call("sam", "working.resume", selection, gone)).toMatchObject({ ok: false });
  expect(await call("sam", "working.list", {}, gone)).toMatchObject({ result: [] });
  expect(
    await call(
      "li",
      "app.set",
      { app: "sales", visibility: "restricted", groups: [] },
      { cube: fake.cube },
    ),
  ).toMatchObject({ ok: true });
  expect(await call("sam", "working.resume", selection, web)).toMatchObject({ ok: false });
  expect(await call("sam", "working.list", {}, web)).toMatchObject({ result: [] });
  expect(await call("sam", "working.edit", { ...selection, next: lead.next }, web)).toMatchObject({
    ok: false,
  });
  expect(await call("sam", "working.remove", selection, web)).toMatchObject({ ok: true });
  expect(stored(libraryDir)).toEqual([]);
  expect(
    await call(
      "li",
      "app.set",
      { app: "sales", visibility: "restricted", groups: ["finance"] },
      { cube: fake.cube },
    ),
  ).toMatchObject({ ok: true });
  expect(await call("sam", "working.resume", selection, web)).toMatchObject({ ok: false });
});
