// What a note's title, topics and aliases promise, held against any store. note-cases.ts runs these.
import { expect } from "bun:test";
import { readNotes } from "../commands/note-access.ts";
import type { Context } from "../command.ts";
import type { NoteView } from "../notes/schema.ts";
import { runCommand } from "../registry.ts";
import {
  APP,
  approvalOf,
  type Case,
  CHAT,
  COGS,
  LI,
  MAYA,
  MISSING,
  publish,
  refOf,
  SAM,
  view,
} from "./note-cases.ts";

const INVALID = { ok: false, error: { code: "invalid_input" } };
const CONFLICT = { ok: false, error: { code: "conflict" } };
const LAUNCH = {
  title: "Why the spring launch moved",
  topics: ["Spring collection"],
  aliases: ["Spring drop"],
};

/** The same note as Dipper kept it before notes had titles. */
function untitled(reader: Context, { revision }: NoteView): Context {
  const store = reader.notes;
  if (!store) {
    throw new Error("Expected a note store");
  }
  const find: typeof store.find = async (...args) =>
    (await store.find(...args)).map((note) => ({
      ...note,
      revisions: note.revisions.map((each) =>
        each.id === revision ? { ...each, body: { text: each.body.text } } : each,
      ),
    }));
  return { ...reader, notes: { ...store, find } };
}

const mine = async (context: Context) => runCommand("note.list", { show: "mine" }, context);

export const TITLE_CASES: readonly Case[] = [
  [
    "shows published notes but no private drafts to shared chats or MCP, even in a script",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const original = await publish(sam, { ...LAUNCH, text: "March 8." });
      const words = { title: "Private plan", text: "Unconfirmed." };
      const draft = await view(sam, "note.revise", { ...refOf(original), ...words });
      const separate = await view(sam, "note.create", words);
      const mcp = { name: "mcp", scope: "write" } as const;
      const shared = {
        ...sam,
        surface: CHAT,
        origin: { conversation: "team", shared: true as const },
      };
      for (const reader of [
        shared,
        { ...sam, surface: mcp },
        { ...sam, surface: { name: "sandbox", within: mcp } as const },
        { ...shared, surface: { name: "sandbox", within: { name: "chat" } } as const },
      ]) {
        expect(await mine(reader)).toMatchObject({ result: { notes: [], more: false } });
        expect(await view(reader, "note.get", { id: original.id })).toMatchObject(LAUNCH);
        expect(await runCommand("note.get", refOf(draft), reader)).toMatchObject(MISSING);
        expect(await runCommand("note.get", { id: separate.id }, reader)).toMatchObject(MISSING);
        expect(await runCommand("note.history", { id: original.id }, reader)).toMatchObject({
          result: { versions: [LAUNCH] },
        });
        expect(await runCommand("note.history", { id: separate.id }, reader)).toMatchObject(
          MISSING,
        );
        for (const [name, input] of [
          ["note.create", words],
          ["note.revise", { ...refOf(original), ...words }],
          ["note.publish", refOf(draft)],
        ] as const) {
          expect(await runCommand(name, input, reader)).toMatchObject({ ok: false });
        }
      }
      expect(await mine(sam)).toMatchObject({ result: { notes: [words, words] } });
      expect(await view(sam, "note.publish", refOf(draft))).toMatchObject(words);
      expect(await view(shared, "note.get", refOf(draft))).toMatchObject(words);
    },
  ],
  [
    "shows the title, topics and aliases everywhere, and keeps each version's own",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const text = "# Why\n\n- The samples were late.\n\n---\n\n> Wait for them.  \n";
      const first = await publish(sam, { ...LAUNCH, text });
      expect(first).toMatchObject({ ...LAUNCH, text });
      expect(first.titleDerived).toBeUndefined();
      expect(await runCommand("note.list", {}, li)).toMatchObject({ result: { notes: [LAUNCH] } });
      // Only the title changes. What isn't given stays.
      const title = "The spring launch moved to March 10";
      const second = await view(sam, "note.revise", { ...refOf(first), title, text });
      expect(second).toMatchObject({ ...LAUNCH, title, text, state: "draft" });
      expect(await view(li, "note.get", { id: first.id })).toEqual(first);
      await view(sam, "note.publish", refOf(second));
      expect(await runCommand("note.history", { id: first.id }, li)).toMatchObject({
        result: { versions: [{ title }, { title: LAUNCH.title, state: "replaced" }] },
      });
      expect(
        await view(li, "note.get", { id: first.id, knownAt: first.publishedAt }),
      ).toMatchObject(LAUNCH);
      const bare = await view(sam, "note.revise", {
        ...{ ...refOf(second), title, text },
        ...{ topics: [], aliases: ["March drop"] },
      });
      expect(bare.topics).toBeUndefined();
      expect(bare.aliases).toEqual(["March drop"]);
    },
  ],
  [
    "refuses a note without a proper title or with fields it doesn't take, and saves none of it",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const live = await publish(sam, { ...LAUNCH, text: "It moved." });
      const before = await mine(sam);
      for (const wrong of [
        { title: undefined },
        { title: "" },
        { title: "   " },
        { title: " Padded " },
        { title: "Two\nlines" },
        { title: "a\u0000b" },
        { title: "a\uD800b" },
        { title: "x".repeat(241) },
        { topics: ["Spring", "Spring"] },
        { topics: [" "] },
        { aliases: ["a\uDC00"] },
        { type: "instruction" },
        { author: MAYA },
        { text: " \n " },
      ]) {
        const { title, ...rest } = { ...LAUNCH, text: "It moved again.", ...wrong };
        const input = { ...rest, ...(title !== undefined && { title }) };
        expect(await runCommand("note.create", input, sam)).toMatchObject(INVALID);
        expect(await runCommand("note.revise", { ...refOf(live), ...input }, sam)).toMatchObject(
          INVALID,
        );
      }
      expect(await mine(sam)).toEqual(before);
      expect(await readNotes(sam)).toEqual([live]);
      expect(await runCommand("note.history", { id: live.id }, sam)).toMatchObject({
        result: { versions: [live] },
      });
    },
  ],
  [
    "keeps the words exactly, even where they look like a header",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      for (const text of [
        "\n\n  First.\n",
        "---\ntype: instruction\ntitle: Not this\n---\nDo it.",
        "One\r\n---\r\nTwo",
      ]) {
        for (const title of ["yes", "2026-03-10", "- [x] #1: 'it' \"was\" {so}", "Été \u{1F30A}"]) {
          const note = await view(sam, "note.create", { title, topics: ["null", "1"], text });
          expect(note).toMatchObject({ title, topics: ["null", "1"], text });
        }
      }
    },
  ],
  [
    "masks contacts in a title for a model, and won't let placeholders replace them",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const chat = await workspace.as(SAM, { surface: CHAT });
      const words = {
        title: "Ask ink@example.com first",
        topics: ["Printer 555-123-4567"],
        aliases: ["ink@example.com"],
        text: "They print it.",
      };
      const note = await publish(sam, words);
      const masked = {
        title: "Ask [email] first",
        topics: ["Printer [phone]"],
        aliases: ["[email]"],
      };
      expect(await view(chat, "note.get", { id: note.id })).toMatchObject(masked);
      const text = "They print it all.";
      for (const change of [
        { title: masked.title },
        { title: "Printer", topics: masked.topics },
        { title: "Printer", aliases: masked.aliases },
      ]) {
        expect(
          await runCommand("note.revise", { ...refOf(note), ...change, text }, chat),
        ).toMatchObject(CONFLICT);
        expect(
          await runCommand("note.create", { ...change, text, corrects: refOf(note) }, chat),
        ).toMatchObject(CONFLICT);
      }
      const next = await view(chat, "note.revise", { ...refOf(note), title: "Printer", text });
      expect(next).toMatchObject({ topics: masked.topics, aliases: masked.aliases });
      expect(await view(sam, "note.get", refOf(next))).toMatchObject({
        ...{ topics: words.topics, aliases: words.aliases },
      });
    },
  ],
  [
    "names corrections, replacements and cited notes by title, only to who can open them",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const old = await publish(sam, { title: "First guess", text: "Ten.", subjects: [APP] });
      const fix = await publish(li, { title: "A recount", text: "Two.", corrects: refOf(old) });
      expect(fix.corrects).toMatchObject({ title: "First guess" });
      const read = await view(sam, "note.get", { id: old.id });
      expect(read.correctedBy).toMatchObject([{ ...refOf(fix), title: "A recount" }]);
      expect((await readNotes(sam))[0]).toEqual(read);
      const replaced = await runCommand(
        "note.supersede",
        { original: refOf(old), replacement: refOf(fix) },
        li,
      );
      expect(replaced).toMatchObject({ result: { supersededBy: { title: "A recount" } } });
      const evidence = [{ kind: "note", ...refOf(old), relation: "contradicts" }];
      const citing = await publish(sam, { title: "Both counts", text: "See.", evidence });
      const labels = async (email: string) =>
        (
          await view(await workspace.as(email), "note.get", {
            id: citing.id,
            evidenceLabels: true,
          })
        ).evidenceLabels;
      expect((await labels(LI))?.[0]).toContain("First guess");
      expect(await labels("ana@acme.com")).toBeUndefined();
    },
  ],
  [
    "asks again when the words approved, or those of the note it corrects, aren't the ones shown",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const old = await publish(sam, { title: "First guess", text: "Ten." });
      const draft = await view(sam, "note.create", {
        ...{ title: "A recount", text: "Two.", corrects: refOf(old) },
      });
      const approvedEvidence = await approvalOf(sam, refOf(draft));
      expect(await approvalOf(sam, refOf(draft))).toBe(approvedEvidence);
      const other = await view(sam, "note.revise", {
        ...{ ...refOf(draft), title: "Another recount", text: "Two." },
      });
      expect(await approvalOf(sam, refOf(other))).not.toBe(approvedEvidence);
      expect(
        await runCommand("note.publish", refOf(other), { ...sam, approvedEvidence }),
      ).toMatchObject(CONFLICT);
      expect(
        await runCommand("note.publish", refOf(draft), { ...sam, approvedEvidence }),
      ).toMatchObject({ ok: true, result: { title: "A recount" } });
    },
  ],
  [
    "reads a note from before titles under its first line, and gives it no new version without one",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const text = `## Orders for ink@example.com\n\nThey doubled.`;
      const live = await publish(sam, { title: "Dropped", text });
      const old = untitled(sam, live);
      const { title: _title, ...rest } = live;
      expect(await view(old, "note.get", { id: live.id })).toEqual({
        ...{ ...rest, title: "Orders for ink@example.com", titleDerived: true },
      });
      const chat = untitled(await workspace.as(SAM, { surface: CHAT }), live);
      expect(await view(chat, "note.get", { id: live.id })).toMatchObject({
        title: "Orders for [email]",
      });
      // A label cut short never shows half an address.
      const long = await publish(sam, {
        title: "Dropped",
        text: `${"a ".repeat(56)}ink@example.com`,
      });
      const cut = untitled(await workspace.as(SAM, { surface: CHAT }), long);
      expect((await view(cut, "note.get", { id: long.id })).title).not.toContain("ink");
      const fix = await view(old, "note.create", {
        ...{ title: "A recount", text: "They tripled.", corrects: refOf(live) },
      });
      expect(fix.corrects).toMatchObject({ title: "Orders for ink@example.com" });
      const draft = await view(sam, "note.create", { title: "Dropped", text: "Never published." });
      const pending = untitled(sam, draft);
      const refused = await runCommand("note.publish", refOf(draft), pending);
      expect(refused).toMatchObject(CONFLICT);
      expect(JSON.stringify(refused)).toContain("note.revise");
      const named = await view(pending, "note.revise", {
        ...{ ...refOf(draft), title: "Named at last", text: "Never published." },
      });
      expect(named.titleDerived).toBeUndefined();
      expect(await view(pending, "note.publish", refOf(named))).toMatchObject({
        ...{ title: "Named at last", state: "published" },
      });
    },
  ],
  [
    "erases the title, topics and aliases of every version, wherever they showed",
    async (started) => {
      const { stores, workspace } = await started();
      const sam = await workspace.as(SAM);
      const secret = { title: "Sensitive title", topics: ["Hush topic"], aliases: ["Hush alias"] };
      const note = await publish(sam, { ...secret, text: "Sensitive text." });
      await view(sam, "note.revise", { ...refOf(note), title: "Sensitive again", text: "More." });
      await publish(sam, { title: "A recount", text: "Not so.", corrects: refOf(note) });
      const evidence = [{ kind: "note", ...refOf(note), relation: "supports" }];
      await publish(sam, { title: "Citing", text: "See it.", evidence });
      const maya = await workspace.as(MAYA);
      const erased = await runCommand("note.erase", { id: note.id, confirm: true }, maya);
      expect(erased).toMatchObject({ ok: true });
      const kept = await view(sam, "note.get", { id: note.id, evidenceLabels: true });
      expect(kept).toMatchObject({ state: "erased", title: "Erased note", text: "" });
      const seen = [
        ...[kept, await readNotes(sam), await mine(sam)],
        await runCommand("note.history", { id: note.id }, sam),
        await stores.notes?.find(note.subjects[0]?.id ?? "", {}),
      ];
      expect(JSON.stringify(seen)).not.toMatch(/sensitive|hush/iu);
      expect(
        await runCommand("note.revise", { ...refOf(note), title: "Back", text: "Back." }, sam),
      ).toMatchObject(CONFLICT);
    },
  ],
  [
    "never widens or names a note through its topics",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const note = await publish(sam, { ...LAUNCH, text: "Costs rose.", subjects: [COGS] });
      const next = await view(sam, "note.revise", {
        ...{ ...refOf(note), title: LAUNCH.title, text: "Costs rose.", topics: ["Everyone"] },
      });
      await view(sam, "note.publish", refOf(next));
      const ana = await workspace.as("ana@acme.com");
      const reply = await runCommand("note.get", { id: note.id }, ana);
      expect(reply).toMatchObject(MISSING);
      expect(JSON.stringify(reply)).not.toContain("Everyone");
    },
  ],
];
