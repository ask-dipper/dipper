import { expect, it } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { decision, addRoutine } from "../test/context-notes.ts";
import { answer } from "../test/result.ts";
import { NoteDetail, type NoteInput } from "../notes/schema.ts";
import { Sources } from "../notes/evidence-schema.ts";
import { NOW } from "./client-repo.ts";

it("retrieves scoped guidance, relevant references and explicit mentions, never following a mention as a link", async () => {
  const { call } = await libraryFixture();
  const save = async (input: NoteInput) => answer(NoteDetail, await call("li", "note.save", input));
  const shared = await save(decision());
  const privateNote = await save({
    ...decision("personal", "Display format"),
    type: "Preference",
    body: "Show totals first.",
  });
  const ref = await save({ ...decision("personal", "Friday refunds"), inclusion: "Reference" });
  const other = await save({
    ...decision("personal", "Saturday plan"),
    body: "Count units.",
    inclusion: "Reference",
  });
  await call("li", "note.link", { from: shared.id, to: other.id });
  const get = async (text: string, scope: string[] = []) =>
    answer(Sources, await call("li", "note.resolve", { text, scope })).map((x) => x.id);
  expect(await get("Tell me the time.")).toEqual([privateNote.id]);
  const found = await get("Could refunds explain Friday?", ["app:sales"]);
  expect(found).toContain(ref.id);
  expect(found).toContain(shared.id);
  expect(found).not.toContain(other.id);
  expect(await get(`Inspect @${other.id}`)).toContain(other.id);
  expect(await get(`[ID](${other.id})`)).toContain(other.id);
  const tagged = await get("Explain [Weekly sales](app:sales)");
  expect(tagged).toContain(shared.id);
  expect(tagged).toContain("app:sales");
  expect(await get("Here", ["component:sales:orders"])).toContain(shared.id);
  expect(await call("sam", "note.resolve", { text: `@${other.id}` })).toMatchObject({ result: [] });
  expect(
    await call("ana", "note.resolve", { text: `@${shared.id}`, scope: ["app:sales"] }),
  ).toMatchObject({ result: [] });
});
it("does not expand app-only guidance to every chat when a reference survives deletion", async () => {
  const f = await libraryFixture(true);
  const { call } = f;
  const routine = await addRoutine(f);
  const { id } = answer(NoteDetail, await call("li", "note.save", decision()));
  const resolve = async (text: string, scope: string[] = []) =>
    answer(Sources, await call("li", "note.resolve", { text, scope })).map((e) => e.id);
  expect(await call("li", "note.link", { from: routine, to: id })).toMatchObject({ ok: true });
  const otherTopic = "List active customers.";
  expect(await resolve(otherTopic, ["app:sales"])).toContain(id);
  expect(await resolve(otherTopic)).not.toContain(id);
  expect(await call("li", "app.remove", { app: "sales", confirm: true })).toMatchObject({
    ok: true,
  });
  expect(await resolve(otherTopic)).not.toContain(id);
  expect(await resolve(otherTopic, [routine])).not.toContain(id);
  expect(await resolve("When is the refund date?")).toContain(id);
  expect(await resolve(`Check @${id}`)).toContain(id);
  const saved = answer(NoteDetail, await call("li", "note.get", { id }));
  expect(saved).toMatchObject({ home: "standalone", inclusion: "Reference", preserved: true });
  expect(saved.reviewReason).toContain("Reference");
  expect(await call("li", "note.review", { id, version: saved.version })).toMatchObject({
    ok: true,
  });
  expect(await resolve(otherTopic)).not.toContain(id);
});
it("keeps stale or disputed claims out of evidence and rechecks old citations after a change, removal, expiry or revocation", async () => {
  const { call } = await libraryFixture();
  const note = answer(NoteDetail, await call("li", "note.save", decision()));
  const target = {
    id: note.id,
    version: note.version,
    days: 7,
    evidence: "Checked the payout ledger.",
  };
  await call("li", "note.verify", target);
  const input = { text: "Friday refunds", scope: ["app:sales"] };
  const resolve = async () => answer(Sources, await call("sam", "note.resolve", input));
  const results = await resolve();
  const entry = results.find((e) => e.id === note.id);
  expect(entry).toMatchObject({ status: "Verified", body: note.body, evidence: target.evidence });
  const keys = results.map((e) => e.key);
  const aged = answer(
    Sources,
    await call("sam", "note.resolve", input, {
      now: () => new Date(Date.parse(NOW) + 7 * 86400000),
    }),
  );
  expect(aged.find((e) => e.id === note.id)).toMatchObject({ status: "Stale" });
  expect(JSON.stringify(aged)).not.toContain(note.body);
  await call("li", "note.dispute", {
    id: note.id,
    version: 2,
    evidence: "Check the refund day again.",
  });
  expect(JSON.stringify(await resolve())).not.toContain(note.body);
  const after = answer(Sources, await call("sam", "note.citations", { keys }));
  expect(after.find((e) => e.id === note.id)?.status).toBe("Disputed");
  expect(
    (await call("li", "app.set", { app: "sales", visibility: "restricted", groups: [] })).ok,
  ).toBe(true);
  expect(await call("sam", "note.citations", { keys })).toMatchObject({ result: [] });
  expect(await call("sam", "note.mentions")).toMatchObject({ ok: true });
  expect(JSON.stringify(await call("sam", "note.mentions"))).not.toContain(note.title);
  expect(await resolve()).toEqual([]);
  await call("li", "note.remove", { id: note.id, version: 3 });
  expect(JSON.stringify(await call("li", "note.citations", { keys }))).not.toContain(note.id);
});
it("excludes a single note throughout a retry, without changing it or hiding related policy and object context", async () => {
  const { call } = await libraryFixture();
  const { id } = answer(NoteDetail, await call("li", "note.save", decision()));
  const text = `Explain @${id}`,
    scope = ["app:sales"];
  const initial = answer(Sources, await call("li", "note.resolve", { text, scope }));
  const retry = { withoutNote: id, surface: { name: "chat" as const } };
  expect(JSON.stringify(await call("li", "note.resolve", { text, scope }, retry))).not.toContain(
    id,
  );
  expect(await call("li", "note.get", { id }, retry)).toMatchObject({ ok: false });
  expect(await call("li", "note.references", { id: "app:sales" }, retry)).toMatchObject({
    result: { owned: [] },
  });
  expect(answer(Sources, await call("li", "note.resolve", { text, scope }))).toEqual(initial);
});

it("resolves ordinary turns from approved standalone and personal notes without listing chats or loading unrelated objects", async () => {
  const { call, as } = await libraryFixture();
  const { drafts } = as("li");
  if (!drafts) {
    throw new Error("Expected a draft store.");
  }
  let reads = 0;
  const tracking = {
    drafts: {
      ...drafts,
      list: async () => {
        reads++;
        return Promise.resolve([]);
      },
    },
    conversations: async () => {
      reads++;
      return Promise.resolve([]);
    },
  };
  const turn = { text: "Friday refunds", scope: ["conversation:here"] };
  expect(await call("li", "note.resolve", turn, tracking)).toMatchObject({ result: [] });
  const own = answer(NoteDetail, await call("li", "note.save", decision("personal")));
  await call("li", "note.save", decision("app:sales"));
  const sources = answer(Sources, await call("li", "note.resolve", turn, tracking));
  expect(sources.map((r) => r.id)).toEqual([own.id]);
  expect(reads).toBe(0);
});

it("checks only the caller's live chat for conversation notes without inspecting unrelated drafts", async () => {
  const { call, as } = await libraryFixture();
  const { drafts } = as("li");
  if (!drafts) {
    throw new Error("Expected a draft store.");
  }
  const chats = { conversations: async () => Promise.resolve([{ id: "one", createdAt: NOW }]) };
  const note = answer(
    NoteDetail,
    await call("li", "note.save", decision("conversation:one"), chats),
  );
  let draftReads = 0;
  const tracking = {
    drafts: {
      ...drafts,
      list: async () => {
        draftReads++;
        return Promise.resolve([]);
      },
    },
  };
  const input = { text: "Refunds", scope: ["conversation:one"] };
  expect(await call("li", "note.resolve", input, { ...chats, ...tracking })).toMatchObject({
    result: [{ id: note.id }],
  });
  expect(await call("li", "note.resolve", input, tracking)).toMatchObject({ result: [] });
  expect(draftReads).toBe(0);
});
