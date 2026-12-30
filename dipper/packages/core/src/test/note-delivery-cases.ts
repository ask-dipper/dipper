// Who a note is for and whether it is always included, held against any store. note-cases.ts runs these.
import { expect } from "bun:test";
import { readNotes } from "../commands/note-access.ts";
import type { Context } from "../command.ts";
import type { NoteView } from "../notes/schema.ts";
import { runCommand } from "../registry.ts";
import {
  access,
  ANA,
  approvalOf,
  type Case,
  CHAT,
  LI,
  MAYA,
  MISSING,
  publish,
  refOf,
  SAM,
  view,
} from "./note-cases.ts";

const NIA = "nia@acme.com"; // An admin in no group.
const FORBIDDEN = { ok: false, error: { code: "forbidden" } };
const INVALID = { ok: false, error: { code: "invalid_input" } };
const CONFLICT = { ok: false, error: { code: "conflict" } };
const FINANCE = { groups: ["finance"] };
const WORDS = { title: "How we talk", text: "Plainly." };
const PINNED = { ...WORDS, activation: "always" };
const RESTRICTED = { ...WORDS, audience: FINANCE };

/** Revises the exact version, and publishes what that makes. */
async function change(context: Context, from: NoteView, input: object = {}): Promise<NoteView> {
  const draft = await view(context, "note.revise", { ...refOf(from), ...WORDS, ...input });
  return view(context, "note.publish", refOf(draft));
}

async function closed(context: Context, { id, revision }: NoteView, listed = 0): Promise<void> {
  for (const [name, input] of [
    ["note.get", { id }],
    ["note.get", { id, revision }],
    ["note.history", { id }],
    ["note.revise", { id, revision, ...WORDS }],
    ["note.publish", { id, revision }],
    ["note.withdraw", { id, revision }],
  ] as const) {
    expect(await runCommand(name, input, context)).toMatchObject(MISSING);
  }
  expect(await readNotes(context)).toHaveLength(listed);
}

export const DELIVERY_CASES: readonly Case[] = [
  [
    "opens a note only to its audience, in every read, whatever their role",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const note = await publish(maya, RESTRICTED);
      expect(note.audience).toEqual(FINANCE);
      expect(note).not.toHaveProperty("activation");
      expect(await readNotes(await workspace.as(SAM))).toEqual([note]);
      for (const outside of [ANA, NIA]) {
        await closed(await workspace.as(outside), note);
      }
      await access(workspace, { op: "group.remove_people", group: "finance", people: [SAM] });
      await closed(await workspace.as(SAM), note);
    },
  ],
  [
    "leaves every policy to admins, who can't shut a note's own author out",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const li = await workspace.as(LI);
      for (const policy of [
        { activation: "always" },
        { audience: FINANCE },
        { activation: "always", alwaysFor: FINANCE },
      ]) {
        expect(await runCommand("note.create", { ...WORDS, ...policy }, li)).toMatchObject(
          FORBIDDEN,
        );
      }
      expect(await publish(li, { ...WORDS, activation: "on_demand" })).not.toHaveProperty(
        "activation",
      );
      for (const policy of [
        { alwaysFor: FINANCE },
        { activation: "on_demand", alwaysFor: FINANCE },
        { audience: { groups: ["nobody"] } },
        { audience: { groups: ["marketing"] } },
      ]) {
        expect(await runCommand("note.create", { ...WORDS, ...policy }, maya)).toMatchObject(
          INVALID,
        );
      }
    },
  ],
  [
    "keeps a policy left out of a revision, and clears it with null or on_demand",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const policy = { activation: "always", audience: FINANCE, alwaysFor: { roles: ["viewer"] } };
      const first = await publish(maya, { ...WORDS, ...policy });
      const second = await change(maya, first, { text: "Shorter." });
      expect(second).toMatchObject(policy);
      const third = await change(maya, second, { alwaysFor: null });
      expect(third).toMatchObject({ activation: "always", audience: FINANCE });
      expect(third).not.toHaveProperty("alwaysFor");
      const fourth = await change(maya, third, { alwaysFor: { admins: true }, audience: null });
      expect(fourth).not.toHaveProperty("audience");
      const last = await change(maya, fourth, { activation: "on_demand" });
      expect(last).not.toHaveProperty("activation");
      expect(last).not.toHaveProperty("alwaysFor");
    },
  ],
  [
    "never opens an older version to people it wasn't for, now or as of an earlier time",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const ana = await workspace.as(ANA);
      const old = await publish(maya, { ...RESTRICTED, text: "Margins fell." });
      const open = await change(maya, old, { audience: null });
      expect(await view(ana, "note.get", { id: open.id })).toEqual(open);
      expect(await runCommand("note.history", { id: open.id }, ana)).toEqual({
        ok: true,
        result: { versions: [open] },
      });
      const { publishedAt: knownAt = "" } = old;
      for (const input of [refOf(old), { id: old.id, knownAt }]) {
        expect(await runCommand("note.get", input, ana)).toMatchObject(MISSING);
      }
      expect(await readNotes(ana, { knownAt })).toEqual([]);
      expect(await readNotes(await workspace.as(SAM), { knownAt })).toHaveLength(1);
      // Narrowed again, even the version that was open to everyone closes.
      await change(maya, open, { audience: FINANCE });
      await closed(ana, open);
      expect(await readNotes(ana, { knownAt: open.publishedAt ?? "" })).toEqual([]);
    },
  ],
  [
    "lets an admin take over a published note that is always included, under their own name",
    async (started) => {
      const { workspace } = await started();
      const [maya, nia, sam, li] = await Promise.all(
        [MAYA, NIA, SAM, LI].map(async (email) => workspace.as(email)),
      );
      if (!maya || !nia || !sam || !li) {
        throw new Error("Missing person");
      }
      const pinned = await publish(maya, PINNED);
      const theirs = await view(maya, "note.revise", { ...refOf(pinned), ...WORDS });
      expect(await runCommand("note.get", refOf(theirs), nia)).toMatchObject(MISSING);
      const stolen = { ...refOf(theirs), ...WORDS };
      expect(await runCommand("note.revise", stolen, nia)).toMatchObject(MISSING);
      const next = await change(nia, pinned, { text: "Warmly." });
      expect(next).toMatchObject({ author: NIA, activation: "always", state: "published" });
      expect(await runCommand("note.publish", refOf(theirs), maya)).toMatchObject(CONFLICT);
      const history = await runCommand("note.history", { id: pinned.id }, sam);
      expect(history).toMatchObject({
        result: { versions: [{ author: NIA }, { author: MAYA, text: "Plainly." }] },
      });
      // Only while it is always included, and never for anyone but an admin.
      expect(await runCommand("note.revise", { ...refOf(next), ...WORDS }, li)).toMatchObject(
        FORBIDDEN,
      );
      const plain = await publish(sam, WORDS);
      expect(await runCommand("note.revise", { ...refOf(plain), ...WORDS }, nia)).toMatchObject(
        FORBIDDEN,
      );
    },
  ],
  [
    "leaves an always-included note's words, withdrawal and replacement to admins, even its author's",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const pinned = await publish(maya, PINNED);
      const draft = await view(maya, "note.revise", { ...refOf(pinned), ...WORDS });
      const other = await publish(maya, WORDS);
      const policy = await view(maya, "note.create", RESTRICTED);
      const nia = await workspace.as(NIA);
      const demoted = { op: "person.change", email: MAYA, admin: false };
      expect(await runCommand("access.edit", { ops: [demoted] }, nia)).toMatchObject({ ok: true });
      const editor = await workspace.as(MAYA);
      for (const [name, input] of [
        ["note.revise", { ...refOf(pinned), ...WORDS }],
        ["note.revise", { ...refOf(pinned), ...WORDS, activation: "on_demand" }],
        ["note.publish", refOf(draft)],
        ["note.publish", refOf(policy)],
        ["note.withdraw", refOf(pinned)],
        ["note.supersede", { original: refOf(pinned), replacement: refOf(other) }],
      ] as const) {
        expect(await runCommand(name, input, editor)).toMatchObject(FORBIDDEN);
      }
      expect(await view(nia, "note.withdraw", refOf(pinned))).toMatchObject({ state: "withdrawn" });
    },
  ],
  [
    "gives a correction its original's audience, and links neither to anyone outside",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const sam = await workspace.as(SAM);
      const ana = await workspace.as(ANA);
      const original = await publish(maya, RESTRICTED);
      const correction = await publish(sam, { ...WORDS, corrects: refOf(original) });
      expect(correction.audience).toEqual(FINANCE);
      await closed(ana, correction);
      const wide = { ...WORDS, corrects: refOf(original), audience: { roles: ["editor"] } };
      expect(await runCommand("note.create", wide, maya)).toMatchObject(INVALID);
      const widened = { ...refOf(correction), ...WORDS, audience: null };
      expect(await runCommand("note.revise", widened, sam)).toMatchObject({ ok: false });
      // Opened later, the original still doesn't say that a restricted note corrected it.
      const reopened = await change(maya, original, { audience: null });
      const second = await publish(maya, { ...RESTRICTED, corrects: refOf(reopened) });
      const seen = async (reader: Context) =>
        (await view(reader, "note.get", { id: reopened.id })).correctedBy?.map(refOf);
      expect(await seen(sam)).toEqual([refOf(second)]);
      expect(await seen(ana)).toBeUndefined();
      expect(await readNotes(ana)).toEqual([await view(ana, "note.get", { id: reopened.id })]);
    },
  ],
  [
    "narrows a correction with its original, without needing an admin",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const sam = await workspace.as(SAM);
      const original = await publish(maya, WORDS);
      const draft = await view(sam, "note.create", { ...WORDS, corrects: refOf(original) });
      const narrowed = await change(maya, original, { audience: FINANCE });
      // It corrects the version that was open to all, so its own audience is still allowed.
      expect(await view(sam, "note.publish", refOf(draft))).toMatchObject({
        corrects: { newer: true },
      });
      const next = await publish(sam, { ...WORDS, corrects: refOf(narrowed) });
      expect(next.audience).toEqual(FINANCE);
    },
  ],
  [
    "names no restricted note in evidence or as a replacement",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const sam = await workspace.as(SAM);
      const ana = await workspace.as(ANA);
      const secret = await publish(maya, { ...RESTRICTED, title: "Layoffs" });
      const evidence = [{ relation: "supports", kind: "note", ...refOf(secret) }];
      const citing = await publish(sam, { ...WORDS, evidence });
      const read = async (reader: Context) =>
        view(reader, "note.get", { id: citing.id, evidenceLabels: true });
      expect((await read(sam)).evidenceLabels?.join()).toContain("Layoffs");
      expect(await read(ana)).not.toHaveProperty("evidence");
      expect(await runCommand("note.create", { ...WORDS, evidence }, ana)).toMatchObject(MISSING);
      const hides = { original: refOf(citing), replacement: refOf(secret) };
      expect(await runCommand("note.supersede", hides, maya)).toMatchObject(CONFLICT);
      const opened = { original: refOf(secret), replacement: refOf(citing) };
      expect(await runCommand("note.supersede", opened, maya)).toMatchObject({ ok: true });
    },
  ],
  [
    "refuses an approval given for the same words under another policy",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const plain = await view(maya, "note.create", WORDS);
      const pinned = await view(maya, "note.create", PINNED);
      const approvedEvidence = await approvalOf(maya, refOf(plain));
      const approved = { ...maya, approvedEvidence };
      expect(await runCommand("note.publish", refOf(pinned), approved)).toMatchObject(CONFLICT);
      expect(await runCommand("note.publish", refOf(plain), approved)).toMatchObject({ ok: true });
    },
  ],
  [
    "refuses an always-included note written from a masked copy, whoever's AI app sends it",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const chat = await workspace.as(MAYA, { surface: CHAT });
      const masked = { ...PINNED, text: "Write to [email]." };
      expect(await runCommand("note.create", masked, chat)).toMatchObject(CONFLICT);
      expect(await runCommand("note.create", { ...masked, ...WORDS }, chat)).toMatchObject({
        ok: true,
      });
      const pinned = await publish(maya, { ...PINNED, text: "Write to ink@example.com." });
      const plain = await publish(maya, WORDS);
      for (const from of [pinned, plain]) {
        const input = { ...refOf(from), ...masked };
        expect(await runCommand("note.revise", input, chat)).toMatchObject(CONFLICT);
        expect(await runCommand("note.revise", input, maya)).toMatchObject({ ok: true });
      }
    },
  ],
  [
    "keeps what is left of an erased note closed to everyone it wasn't for",
    async (started) => {
      const { workspace } = await started();
      const maya = await workspace.as(MAYA);
      const note = await publish(maya, RESTRICTED);
      expect(await runCommand("note.erase", { id: note.id, confirm: true }, maya)).toMatchObject({
        ok: true,
      });
      expect(await view(await workspace.as(SAM), "note.get", refOf(note))).toMatchObject({
        state: "erased",
      });
      await closed(await workspace.as(ANA), note);
    },
  ],
];
