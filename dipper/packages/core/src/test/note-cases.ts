// What note.* promises, held against any store: a stand-in in the unit tests and the real Postgres
// in the stack tests. Every context is built the way a signed-in surface builds one.
import { memoryAudit, type Entry } from "../usage/audit.ts";
import { expect, it } from "bun:test";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Surface } from "../calls/caller.ts";
import type { Context } from "../command.ts";
import type { Config } from "../config.ts";
import { contextFor } from "../context.ts";
import type { StartedCube } from "./fake-cube.ts";
import { readNotes } from "../commands/note-access.ts";
import { resolveSubject } from "../commands/subjects.ts";
import { type EvidenceLink, type ExactVersion, NoteView } from "../notes/schema.ts";
import { runCommand } from "../registry.ts";
import { newSubjectId, SubjectRef } from "../repo/subject.ts";
import type { Stores } from "../store-types.ts";
import { commitAll } from "./client-repo.ts";
import { repoWithModel } from "./metric-repo.ts";

/** An admin in finance, a developer in both groups, and an admin in no group. */
export const MAYA = "maya@acme.com";
const OMAR = "omar@acme.com";
const NIA = "nia@acme.com";
/** Viewers' and editors' access differs only by group: sam and li finance, ana marketing. */
export const SAM = "sam@acme.com";
export const LI = "li@acme.com";
export const ANA = "ana@acme.com";

const SESSION: Surface = { name: "web", via: "session" };
export const CHAT: Surface = { name: "chat" };
export const APP = { kind: "app", name: "sales" };
const COUNT = { kind: "member", name: "orders.count" };
export const COGS = { kind: "member", name: "orders.cogs" };

const UNCHECKED = {
  ok: false,
  error: {
    code: "upstream",
    message: "Dipper can't check this note's evidence right now. Try again.",
  },
};
export const MISSING = { ok: false, error: { code: "not_found" } };

export interface Workspace {
  readonly repoDir: string;
  readonly as: (email: string, options?: { readonly surface?: Surface }) => Promise<Context>;
}

const NotePage = Type.Object({ notes: Type.Array(NoteView), more: Type.Boolean() });
const AUTH = { secret: "s".repeat(32) };

/** Real contexts over a repo, which read access.yaml again for each call, as a server does. */
export function workspaceOf(
  repoDir: string,
  fake: StartedCube,
  {
    stores,
    config = {},
    signIn = true,
  }: { readonly stores?: Stores; readonly config?: Partial<Config>; readonly signIn?: boolean },
): Workspace {
  return {
    repoDir,
    as: async (email, { surface = SESSION } = {}) =>
      contextFor(
        { repoDir, cube: fake.cube, ...(signIn && { auth: AUTH }), ...config },
        email,
        surface,
        { stores },
      ),
  };
}

/** A repo with an app only finance sees and a Cube member only finance reads, each with its ID. */
export async function noteRepo(): Promise<string> {
  const repoDir = await repoWithModel();
  await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: America/New_York\n");
  await commitAll(repoDir, "Set timezone");
  return repoDir;
}

async function initialized(fake: StartedCube, stores: Stores): Promise<Workspace> {
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  const ready = await runCommand("subject.initialize", {}, await workspace.as(MAYA));
  expect(ready).toMatchObject({ ok: true });
  return workspace;
}

export async function view(context: Context, name: string, input: object): Promise<NoteView> {
  const reply = await runCommand(name, input, context);
  if (!reply.ok) {
    throw new Error(`${name}: ${reply.error.message}`);
  }
  return Value.Parse(NoteView, reply.result);
}

/** Writes and publishes a note, as its author would. */
export async function publish(context: Context, input: object): Promise<NoteView> {
  const { id, revision } = await view(context, "note.create", input);
  return view(context, "note.publish", { id, revision });
}

async function edit(repoDir: string, file: string, from: RegExp, to: string) {
  const path = join(repoDir, file);
  const before = await readFile(path, "utf8");
  const after = before.replace(from, to);
  expect(after).not.toBe(before);
  await writeFile(path, after);
}

export const access = async (workspace: Workspace, op: object): Promise<void> => {
  const reply = await runCommand("access.edit", { ops: [op] }, await workspace.as(MAYA));
  expect(reply).toMatchObject({ ok: true });
};

/** Every way to ask for a note, each of which must answer the same for one that is hidden. */
async function hiddenFrom(context: Context, { id, revision }: NoteView): Promise<void> {
  expect(await runCommand("note.get", { id }, context)).toMatchObject(MISSING);
  expect(await runCommand("note.get", { id, revision }, context)).toMatchObject(MISSING);
  expect(await runCommand("note.history", { id }, context)).toMatchObject(MISSING);
  expect(await runCommand("note.publish", { id, revision }, context)).toMatchObject(MISSING);
  const change = { id, revision, title: "A note", text: "Mine now" };
  expect(await runCommand("note.revise", change, context)).toMatchObject(MISSING);
  for (const show of ["published", "mine"]) {
    const listed = await runCommand("note.list", { show }, context);
    expect(listed).toEqual({ ok: true, result: { notes: [], more: false } });
  }
  const unknown = await runCommand("note.get", { id: newSubjectId() }, context);
  expect(await runCommand("note.get", { id }, context)).toEqual(unknown);
}

interface Started {
  readonly stores: Stores;
  readonly workspace: Workspace;
}
interface Bare {
  readonly fake: StartedCube;
  readonly stores: Stores;
}
export type Case = readonly [
  name: string,
  run: (started: () => Promise<Started>, bare: () => Promise<Bare>) => Promise<void>,
];

export async function approvalOf(context: Context, exact: object): Promise<string> {
  let approved = "";
  await view(
    {
      ...context,
      previewEvidence: (digest) => {
        approved = digest;
      },
    },
    "note.get",
    exact,
  );
  expect(approved).not.toBe("");
  return approved;
}

// Current subjects are identical. Exercise each end independently as a future
// audience restriction would, without adding that policy to production.
function hiding(reader: Context, id: string): Context {
  const store = reader.notes;
  if (!store) {
    throw new Error("Expected a note store");
  }
  return {
    ...reader,
    notes: {
      ...store,
      find: async (...args) => {
        const records = await store.find(...args);
        return records.map((record) => (record.id === id ? { ...record, subjects: [] } : record));
      },
    },
  };
}

const REPLACED = { ok: false, error: { code: "conflict" } };

async function replace(context: Context, original: NoteView, replacement: NoteView) {
  const input = { original: refOf(original), replacement: refOf(replacement) };
  return runCommand("note.supersede", input, context);
}

const REPLACEMENTS: readonly Case[] = [
  [
    "marks a note as replaced for every reader, changes no words and takes no new version",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const old = await publish(sam, {
        title: "A note",
        text: "Orders exclude returns.",
        subjects: [COUNT],
      });
      const draft = await view(sam, "note.revise", {
        ...refOf(old),
        title: "A note",
        text: "Draft.",
      });
      const next = await publish(li, {
        title: "A note",
        text: "Orders include returns.",
        subjects: [COUNT],
      });
      const reply = await replace(sam, old, next);
      expect(reply).toMatchObject({
        ok: true,
        result: {
          title: "A note",
          text: old.text,
          state: "published",
          supersededBy: { ...refOf(next), markedBy: SAM },
        },
      });
      const seen = await view(li, "note.get", { id: old.id });
      expect(reply).toMatchObject({ result: seen });
      expect(await view(li, "note.get", { id: next.id })).toEqual(next);
      // Before the mark was made, nothing had replaced the note.
      const knownAt = next.publishedAt;
      expect((await view(li, "note.get", { id: old.id, knownAt })).supersededBy).toBeUndefined();
      expect(await readNotes(li)).toMatchObject([{ supersededBy: refOf(next) }, { id: next.id }]);
      // A lost reply can be asked for again. Anything else is refused.
      expect(await replace(sam, old, next)).toEqual(reply);
      const third = await publish(sam, { title: "A note", text: "Third.", subjects: [COUNT] });
      expect(await replace(sam, old, third)).toMatchObject(REPLACED);
      expect(await replace(sam, third, old)).toMatchObject(REPLACED);
      expect(await replace(li, next, old)).toMatchObject(REPLACED);
      for (const [name, input] of [
        ["note.publish", refOf(draft)],
        ["note.revise", { ...refOf(old), title: "A note", text: "Again." }],
      ] as const) {
        const refused = await runCommand(name, input, sam);
        expect(refused).toMatchObject(REPLACED);
        expect(JSON.stringify(refused)).toContain("Another note replaced this one");
      }
      // A chain goes on from the newest note.
      expect(await replace(li, next, third)).toMatchObject({ ok: true });
    },
  ],
  [
    "lets only the author, editors, developers and admins who read both notes mark one",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const ana = await workspace.as(ANA);
      const mine = await publish(li, { title: "A note", text: "Li's note." });
      const newer = await publish(sam, { title: "A note", text: "Sam's note." });
      expect(await replace(sam, mine, newer)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
      const secret = await publish(sam, { title: "A note", text: "Costs.", subjects: [COGS] });
      // An editor can't use a note they can't read, and learns nothing of it.
      const unknown = { ...secret, id: newSubjectId() };
      expect(await replace(ana, newer, secret)).toEqual(await replace(ana, newer, unknown));
      expect(await replace(ana, secret, newer)).toMatchObject(MISSING);
      const draft = await view(li, "note.create", { title: "A note", text: "Draft." });
      // Nor does a viewer learn that another person's draft exists.
      const nowhere = { ...draft, id: newSubjectId() };
      const hidden = await replace(sam, mine, draft);
      expect(hidden).toMatchObject(MISSING);
      expect(hidden).toEqual(await replace(sam, mine, nowhere));
      expect(await replace(li, newer, draft)).toMatchObject(REPLACED);
      expect(await replace(await workspace.as(OMAR), newer, draft)).toMatchObject(MISSING);
      expect(await replace(li, mine, mine)).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
      for (const who of [ANA, OMAR, NIA]) {
        const old = await publish(sam, { title: "A note", text: `For ${who}.` });
        expect(await replace(await workspace.as(who), old, newer)).toMatchObject({ ok: true });
      }
    },
  ],
  [
    "refuses a replacement that some readers of the original couldn't open",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const open = await publish(sam, { title: "A note", text: "Orders.", subjects: [COUNT] });
      const costs = await publish(sam, {
        title: "A note",
        text: "Costs.",
        subjects: [COUNT, COGS],
      });
      const refused = await replace(sam, open, costs);
      expect(refused).toMatchObject(REPLACED);
      expect(JSON.stringify(refused)).toContain("not every reader of the original can see");
      expect((await view(sam, "note.get", refOf(open))).supersededBy).toBeUndefined();
      expect(await replace(sam, costs, open)).toMatchObject({ ok: true });
      const everyone = await publish(sam, { title: "A note", text: "For everyone." });
      expect(await replace(sam, open, everyone)).toMatchObject({ ok: true });
    },
  ],
  [
    "shows no trace of a replacement the reader can't open, in reads or refusals",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const old = await publish(sam, { title: "A note", text: "Old." });
      const plain = await view(sam, "note.get", refOf(old));
      const next = await publish(sam, { title: "A note", text: "New." });
      const other = await publish(sam, { title: "A note", text: "Other." });
      const stale = await publish(sam, { title: "A note", text: "First." });
      const later = await view(sam, "note.revise", {
        ...refOf(stale),
        title: "A note",
        text: "Second.",
      });
      await view(sam, "note.publish", refOf(later));
      expect(await replace(sam, old, next)).toMatchObject({ ok: true });
      const blind = hiding(sam, next.id);
      expect(await view(blind, "note.get", refOf(old))).toEqual(plain);
      expect(await runCommand("note.history", { id: old.id }, blind)).toEqual({
        ok: true,
        result: { versions: [plain] },
      });
      expect(await replace(blind, old, next)).toMatchObject(MISSING);
      // The same refusal as for a note that only has a newer version.
      const change = (note: NoteView) => ({ ...refOf(note), title: "A note", text: "Mine." });
      const ordinary = await runCommand("note.publish", refOf(stale), sam);
      expect(ordinary).toMatchObject(REPLACED);
      expect(await runCommand("note.revise", change(old), blind)).toEqual(ordinary);
      expect(await replace(blind, old, other)).toEqual(ordinary);
      expect((await view(sam, "note.get", refOf(old))).supersededBy).toMatchObject(refOf(next));
    },
  ],
  [
    "lets one of two replacements through when both are made at once",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const [one, two] = [
        await publish(sam, { title: "A note", text: "One." }),
        await publish(sam, { title: "A note", text: "Two." }),
      ];
      const crossed = await Promise.all([replace(sam, one, two), replace(sam, two, one)]);
      expect(crossed.filter(({ ok }) => ok)).toHaveLength(1);
      const [old, left, right] = [
        await publish(sam, { title: "A note", text: "Old." }),
        await publish(sam, { title: "A note", text: "Left." }),
        await publish(sam, { title: "A note", text: "Right." }),
      ];
      const raced = await Promise.all([replace(sam, old, left), replace(sam, old, right)]);
      expect(raced.filter(({ ok }) => ok)).toHaveLength(1);
    },
  ],
];

const CORRECTIONS: readonly Case[] = [
  [
    "does not warn of a newer original until its publication was known",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const first = await publish(sam, { title: "A note", text: "Initial" });
      const corrects = refOf(first);
      const correction = await publish(sam, { corrects, title: "A note", text: "Update" });
      const key = refOf(correction);
      const next = await view(sam, "note.revise", { ...corrects, title: "A note", text: "New" });
      const newer = await view(sam, "note.publish", refOf(next));
      expect((await view(sam, "note.get", key)).corrects?.newer).toBe(true);
      expect(
        (await view(sam, "note.get", { ...key, knownAt: correction.recordedAt })).corrects,
      ).toEqual(correction.corrects);
      expect(
        (await view(sam, "note.get", { ...key, knownAt: newer.publishedAt })).corrects?.newer,
      ).toBe(true);
    },
  ],
  [
    "shows only the latest twenty visible corrections without counting private drafts",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const corrects = refOf(await publish(sam, { title: "A note", text: "Original" }));
      const published: NoteView[] = [];
      for (let index = 0; index < 21; index += 1) {
        published.push(
          await publish(li, { corrects, title: "A note", text: `Correction ${String(index)}` }),
        );
      }
      const before = await view(sam, "note.get", corrects);
      const dates = published
        .map((item) => item.publishedAt ?? "")
        .sort((a, b) => b.localeCompare(a))
        .slice(0, 20);
      expect(before.correctedBy?.map((link) => link.publishedAt)).toEqual(dates);
      expect(before.moreCorrections).toBe(true);
      const restricted = published[0];
      if (!restricted) {
        throw new Error("Expected a correction");
      }
      const fewer = await view(hiding(sam, restricted.id), "note.get", corrects);
      expect(fewer.moreCorrections).toBeUndefined();
      expect(fewer.correctedBy).toHaveLength(20);
      expect(fewer.correctedBy?.some((link) => link.id === restricted.id)).toBe(false);
      const noOriginal = await view(hiding(sam, corrects.id), "note.get", refOf(restricted));
      expect(noOriginal.corrects).toBeUndefined();
      expect(new Set(before.correctedBy?.map((link) => link.id)).size).toBe(20);
      await view(li, "note.create", { title: "A note", text: "Private", corrects });
      expect(await view(sam, "note.get", corrects)).toEqual(before);
      expect((await readNotes(sam))[0]).toEqual(before);
    },
  ],
  [
    "checks the original again at commit and accepts independent concurrent corrections",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const original = await publish(li, { title: "A note", text: "Original" });
      const input = { title: "A note", text: "Correction", corrects: refOf(original) };
      const first = await view(sam, "note.create", input);
      const second = await view(li, "note.create", input);
      const updated = await view(li, "note.revise", {
        ...refOf(original),
        title: "A note",
        text: "Updated",
      });
      const store = sam.notes;
      if (!store) {
        throw new Error("Expected a note store");
      }
      const concurrent = {
        ...sam,
        notes: {
          ...store,
          save: async (...args: Parameters<typeof store.save>) => {
            await view(li, "note.publish", refOf(updated));
            return store.save(...args);
          },
        },
      };
      expect(await runCommand("note.publish", refOf(first), concurrent)).toMatchObject({
        error: { code: "conflict" },
      });
      expect((await view(li, "note.get", refOf(original))).correctedBy).toBeUndefined();
      await Promise.all([
        view(sam, "note.publish", refOf(first)),
        view(li, "note.publish", refOf(second)),
      ]);
      const links = (await view(li, "note.get", refOf(original))).correctedBy;
      expect(new Set(links?.map((item) => item.id))).toEqual(new Set([first.id, second.id]));
    },
  ],
  [
    "links corrections only to exact publications, not later versions, and rechecks previews",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const first = await publish(li, {
        title: "A note",
        text: "Ask jo@example.org",
        subjects: [APP, COGS],
      });
      const corrects = refOf(first);
      const input = { title: "A note", text: "There were two", corrects };
      const draft = await view(sam, "note.create", input);
      expect(draft.subjects).toEqual(first.subjects);
      expect(draft.corrects).toMatchObject(corrects);
      const key = refOf(draft);
      expect(await runCommand("note.get", key, li)).toMatchObject(MISSING);
      expect(await readNotes(li)).toEqual([first]);
      expect(await runCommand("note.history", { id: first.id }, li)).toMatchObject({
        result: { versions: [first] },
      });
      const approvedEvidence = await approvalOf(sam, key);
      const newer = await view(li, "note.revise", {
        ...corrects,
        title: "A note",
        text: "Updated",
      });
      const live = await view(li, "note.publish", refOf(newer));
      expect(await runCommand("note.publish", key, { ...sam, approvedEvidence })).toMatchObject({
        error: { code: "conflict" },
      });
      const sent = await view(sam, "note.publish", key);
      expect(sent.corrects).toMatchObject({ ...corrects, newer: true });
      expect(await view(sam, "note.publish", key)).toEqual(sent);
      expect(await view(li, "note.get", { id: first.id })).toEqual(live);
      const before = await view(li, "note.get", { ...corrects, knownAt: live.publishedAt });
      expect(before.correctedBy).toBeUndefined();
      const after = await view(li, "note.get", { ...corrects, knownAt: sent.publishedAt });
      expect(after.correctedBy).toEqual([
        { ...key, title: "A note", author: SAM, publishedAt: sent.publishedAt ?? "" },
      ]);
      expect(await runCommand("note.history", { id: first.id }, li)).toEqual({
        ok: true,
        result: { versions: [live, after] },
      });
      const second = await publish(li, input);
      const chain = await publish(sam, { title: "A note", text: "Updated again", corrects: key });
      expect(
        new Set((await view(li, "note.get", corrects)).correctedBy?.map((link) => link.id)),
      ).toEqual(new Set([second.id, key.id]));
      expect((await view(li, "note.get", key)).correctedBy?.map(refOf)).toEqual([refOf(chain)]);
      await access(workspace, { op: "group.remove_people", group: "finance", people: [SAM] });
      await hiddenFrom(sam, sent);
      expect(
        await runCommand("note.get", { ...key, knownAt: sent.publishedAt }, sam),
      ).toMatchObject(MISSING);
      await access(workspace, { op: "group.add_people", group: "finance", people: [SAM] });
      expect(await view(sam, "note.get", { ...corrects, knownAt: sent.publishedAt })).toEqual(
        after,
      );
    },
  ],
  [
    "refuses correction retargeting, drafts, hidden targets, extra subjects and masked placeholders",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM, { surface: CHAT });
      const draft = await view(await workspace.as(LI), "note.create", {
        subjects: [APP],
        title: "A note",
        text: "Ask jo@example.org",
      });
      const corrects = refOf(draft);
      const input = { corrects, title: "A note", text: "Other" };
      expect(await runCommand("note.create", input, sam)).toMatchObject(MISSING);
      await view(await workspace.as(LI), "note.publish", corrects);
      expect(await runCommand("note.create", input, await workspace.as(ANA))).toMatchObject(
        MISSING,
      );
      expect(await runCommand("note.create", { ...input, subjects: [COUNT] }, sam)).toMatchObject({
        ok: false,
      });
      expect(
        await runCommand("note.create", { corrects, title: "A note", text: "Ask [email]" }, sam),
      ).toMatchObject({ error: { code: "conflict" } });
      const note = await view(sam, "note.create", input);
      expect(await runCommand("note.revise", { ...refOf(note), ...input }, sam)).toMatchObject({
        ok: false,
      });
      expect(
        await runCommand(
          "note.revise",
          { ...refOf(note), title: "A note", text: "Ask [email]" },
          sam,
        ),
      ).toMatchObject({ error: { code: "conflict" } });
      const revised = await view(sam, "note.revise", {
        ...refOf(note),
        title: "A note",
        text: "Changed",
      });
      expect(revised.corrects).toMatchObject(corrects);
      expect(JSON.stringify(revised)).not.toContain("jo@example.org");
    },
  ],
  [
    "refuses correction writes during outages and rolls back refused publications",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const first = await publish(sam, { title: "A note", text: "Cost", subjects: [COGS] });
      const input = { corrects: refOf(first), title: "A note", text: "Recheck" };
      const draft = await view(sam, "note.create", input);
      const down = {
        ...sam,
        cube: { ...sam.cube, apiUrl: "http://127.0.0.1:1/cubejs-api/v1", metas: new Map() },
      };
      const refused = await runCommand("note.create", input, down);
      expect(refused).toMatchObject(MISSING);
      expect(refused).toEqual(
        await runCommand(
          "note.create",
          { ...input, corrects: { id: newSubjectId(), revision: newSubjectId() } },
          sam,
        ),
      );
      expect(refused).toEqual(await runCommand("note.create", input, await workspace.as(ANA)));
      for (const [name, args] of [
        ["note.revise", { ...refOf(draft), title: "A note", text: "Changed" }],
        ["note.publish", refOf(draft)],
      ] as const) {
        expect(await runCommand(name, args, down)).toMatchObject({ error: { code: "upstream" } });
      }
      expect(
        await runCommand("note.publish", refOf(draft), { ...sam, audit: undefined }),
      ).toMatchObject({ ok: false });
      expect(await readNotes(sam)).toEqual([first]);
      expect(await runCommand("note.list", { show: "mine" }, sam)).toEqual({
        ok: true,
        result: { notes: [draft], more: false },
      });
      const sent = await view(sam, "note.publish", refOf(draft));
      expect((await readNotes(sam))[0]?.correctedBy?.map(refOf)).toEqual([refOf(sent)]);
    },
  ],
];
export function refOf({ id, revision }: ExactVersion): ExactVersion {
  return { id, revision };
}

const CASES: readonly Case[] = [
  ...CORRECTIONS,
  ...REPLACEMENTS,
  [
    "won't silently drop metric evidence when Cube is down, even through a cited note",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const target = await publish(sam, { title: "A note", text: "Report", subjects: [COGS] });
      const metric = { kind: "member", id: target.subjects[0]?.id, relation: "supports" };
      const citation = {
        kind: "note",
        id: target.id,
        revision: target.revision,
        relation: "supports",
      };
      const text = "Explanation";
      const reports: unknown[][] = [];
      const down = {
        ...sam,
        cube: { ...sam.cube, apiUrl: "http://127.0.0.1:1/cubejs-api/v1", metas: new Map() },
        reportNoteAccess: (...args: unknown[]) => reports.push(args),
      };
      const unknown = await runCommand(
        "note.create",
        { title: "A note", text, evidence: [{ ...citation, id: newSubjectId() }] },
        sam,
      );
      expect(unknown).toMatchObject(MISSING);
      const citeNote = { title: "A note", text, evidence: [citation] };
      expect(await runCommand("note.create", citeNote, down)).toEqual(unknown);
      expect(await runCommand("note.create", citeNote, await workspace.as(ANA))).toEqual(unknown);
      for (const link of [metric, citation]) {
        const input = { title: "A note", text, evidence: [link] };
        const live = await publish(sam, input);
        const editInput = { id: live.id, revision: live.revision, title: "A note", text };
        const pending = await view(sam, "note.revise", editInput);
        const publishInput = { id: pending.id, revision: pending.revision };
        const before = await runCommand("note.list", { show: "mine" }, sam);
        expect((await view(down, "note.get", { id: live.id })).evidence).toBeUndefined();
        expect(await runCommand("note.create", input, down)).toMatchObject(
          link.kind === "note" ? MISSING : UNCHECKED,
        );
        expect(await runCommand("note.revise", editInput, down)).toMatchObject(UNCHECKED);
        expect(await runCommand("note.publish", publishInput, down)).toMatchObject(UNCHECKED);
        expect(await runCommand("note.list", { show: "mine" }, sam)).toEqual(before);
        expect(await view(sam, "note.get", { id: live.id })).toEqual(live);
        const cleared = await view(down, "note.revise", { ...editInput, evidence: [] });
        expect(cleared.evidence).toBeUndefined();
        const app = await resolveSubject(sam, { kind: "app", name: "sales" });
        const other = [{ kind: "app", id: app?.id, relation: "supports" }];
        expect(await view(down, "note.revise", { ...editInput, evidence: other })).toMatchObject({
          evidence: other,
        });
        expect(await view(sam, "note.create", input)).toMatchObject(input);
        expect(await view(sam, "note.revise", editInput)).toMatchObject(input);
        expect(await view(sam, "note.publish", publishInput)).toMatchObject(input);
      }
      expect(reports.length).toBeGreaterThan(0);
      expect(reports.every((args) => args.length === 0)).toBe(true);
    },
  ],
  [
    "won't save a change after a failed lookup of a cited note",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const store = sam.notes;
      if (!store) {
        throw new Error("Expected a note store");
      }
      const target = await publish(sam, { title: "A note", text: "Report" });
      const evidence = [
        { kind: "note", id: target.id, revision: target.revision, relation: "supports" },
      ];
      const input = { title: "A note", text: "Explanation", evidence };
      const live = await publish(sam, input);
      const change = { id: live.id, revision: live.revision, title: "A note", text: "New" };
      const pending = await view(sam, "note.revise", change);
      const down: Context = {
        ...sam,
        notes: {
          ...store,
          find: async (id, filter) => {
            if (filter.ids?.includes(target.id) === true) {
              throw new Error("Read failed");
            }
            return store.find(id, filter);
          },
        },
      };
      const publishInput = { id: pending.id, revision: pending.revision };
      const before = await runCommand("note.list", { show: "mine" }, sam);
      expect((await view(down, "note.get", publishInput)).evidence).toBeUndefined();
      expect(await runCommand("note.revise", change, down)).toMatchObject(UNCHECKED);
      expect(await runCommand("note.publish", publishInput, down)).toMatchObject(UNCHECKED);
      expect(await runCommand("note.create", input, down)).toMatchObject(UNCHECKED);
      expect(await runCommand("note.list", { show: "mine" }, sam)).toEqual(before);
      expect(await view(sam, "note.get", { id: live.id })).toEqual(live);
      expect(await view(sam, "note.publish", publishInput)).toMatchObject({ evidence });
    },
  ],
  [
    "pins the notebook before publishing, marks changes for readers and follows only its ID",
    async (started) => {
      const { workspace } = await started();
      const { repoDir } = workspace;
      const sam = await workspace.as(SAM);
      const file = "apps/sales/app.yaml";
      await edit(repoDir, file, /id: sales/u, "id: sales\nanalysis: true");
      const target = await resolveSubject(sam, { kind: "analysis", name: "sales" });
      if (target?.revision === undefined) {
        throw new Error("Expected a notebook revision");
      }
      const link: EvidenceLink = {
        kind: "analysis",
        id: target.id,
        revision: target.revision,
        relation: "supports",
      };
      const input = { title: "A note", text: "Review the totals.", evidence: [link] };
      const { id, revision } = await view(sam, "note.create", input);
      const read = async () => (await view(sam, "note.get", { id })).evidence;
      expect(await read()).toEqual([link]);
      const approved = await approvalOf(sam, { id, revision });
      await edit(repoDir, file, /Weekly sales/u, "Monthly sales");
      expect(
        await runCommand("note.publish", { id, revision }, { ...sam, approvedEvidence: approved }),
      ).toMatchObject({ ok: false, error: { code: "conflict" } });
      const changed = [{ ...link, changed: true as const }];
      expect((await view(sam, "note.publish", { id, revision })).evidence).toEqual(changed);
      expect((await view(await workspace.as(ANA), "note.get", { id })).evidence).toBeUndefined();
      expect(await runCommand("note.create", input, sam)).toMatchObject({
        ok: false,
        error: {
          code: "conflict",
          message: "The notebook changed. Use subject.resolve to check its current revision.",
        },
      });
      const revised = await view(sam, "note.revise", {
        id,
        revision,
        title: "A note",
        text: "Edited",
        evidence: await read(),
      });
      expect(revised.evidence).toEqual(changed);
      await edit(repoDir, file, /Monthly sales/u, "Weekly sales");
      expect(await read()).toEqual([link]);
      expect((await view(sam, "note.get", { id, revision: revised.revision })).evidence).toEqual([
        link,
      ]);
      await edit(repoDir, file, /Weekly sales/u, "Daily sales");
      expect(await read()).toEqual(changed);
      const path = join(repoDir, "apps/sales/subject.id");
      for (const replacement of ["broken", newSubjectId()]) {
        await writeFile(path, replacement);
        expect(await read()).toBeUndefined();
      }
      await rm(path);
      expect(await read()).toBeUndefined();
      await writeFile(path, target.id);
      expect(await read()).toEqual(changed);
    },
  ],
  [
    "records a load observation on its source and cites a dashboard through a rename and removal",
    async (started) => {
      const { workspace } = await started();
      const { repoDir } = workspace;
      await mkdir(join(repoDir, "pipes"));
      await writeFile(join(repoDir, "dipper.config.yaml"), "{}\n");
      await writeFile(join(repoDir, "pipes/helpdesk.yaml"), "{}\n");
      await writeFile(
        join(repoDir, "client.yaml"),
        "reporting_time_zone: UTC\npipes: {helpdesk: {}}\n",
      );
      await commitAll(repoDir, "Add a source");
      expect(await runCommand("subject.initialize", {}, await workspace.as(MAYA))).toMatchObject({
        ok: true,
      });
      const omar = await workspace.as(OMAR);
      const id = (await resolveSubject(omar, { kind: "app", name: "sales" }))?.id;
      const evidence: EvidenceLink[] = [{ kind: "app", id: id ?? "", relation: "contradicts" }];
      const note = await publish(omar, {
        title: "A note",
        text: "Today's load finished late.",
        subjects: [{ kind: "source", name: "pipe.helpdesk" }],
        evidence,
      });
      const read = async () => (await view(omar, "note.get", { id: note.id })).evidence;
      const folder = join(repoDir, "apps/sales");
      const moved = join(repoDir, "apps/orders");
      await rename(folder, moved);
      await edit(repoDir, "apps/orders/app.yaml", /id: sales/u, "id: orders");
      expect(await read()).toEqual(evidence);
      await rename(moved, folder);
      await edit(repoDir, "apps/sales/app.yaml", /id: orders/u, "id: sales");
      await rm(join(folder, "subject.id"));
      expect(await read()).toBeUndefined();
      await writeFile(join(folder, "subject.id"), newSubjectId());
      expect(await read()).toBeUndefined();
    },
  ],
  [
    "checks evidence independently on every read, revision and publication, even after losing access",
    async (started) => {
      const { workspace, stores } = await started();
      const sam = await workspace.as(SAM);
      const target = await publish(sam, {
        subjects: [APP],
        ...{ title: "A note", text: "Ask jo@outside.example." },
      });
      const evidence: EvidenceLink[] = [
        { relation: "supports", kind: "app", id: target.subjects[0]?.id ?? "" },
        { relation: "contradicts", kind: "note", id: target.id, revision: target.revision },
      ];
      const words = { title: "A note", text: "An observation." };
      const draft = await view(sam, "note.create", { ...words, evidence });
      expect(draft.evidence).toEqual(evidence);
      expect(draft.evidenceLabels).toBeUndefined();
      const exact = { id: draft.id, revision: draft.revision };
      expect(await runCommand("note.get", exact, await workspace.as(LI))).toMatchObject(MISSING);
      const live = await view(sam, "note.publish", exact);
      expect(await view(sam, "note.publish", exact)).toEqual(live);
      expect(JSON.stringify(await stores.audit?.list({}))).not.toContain(target.revision);
      const newer = await view(sam, "note.revise", {
        ...{ ...refOf(target), ...words },
      });
      await view(sam, "note.publish", { id: newer.id, revision: newer.revision });
      const chat = await workspace.as(SAM, { surface: CHAT });
      const read = await view(chat, "note.get", exact);
      expect(read.evidence).toEqual(evidence);
      expect(read.evidenceLabels).toBeUndefined();
      const labeled = await view(chat, "note.get", { ...exact, evidenceLabels: true });
      expect(labeled.evidenceLabels?.[0]).toBe("sales");
      expect(labeled.evidenceLabels?.[1]).toContain(target.recordedAt.slice(0, 10));
      expect(JSON.stringify(read)).not.toContain("jo@outside.example");
      const next = await view(sam, "note.revise", { ...exact, ...words });
      expect(next.evidence).toEqual(evidence);
      await access(workspace, { op: "group.remove_people", group: "finance", people: [SAM] });
      const { evidence: omitted, ...plain } = live;
      expect(omitted).toEqual(evidence);
      const ana = await workspace.as(ANA);
      expect(
        await view(ana, "note.get", { ...exact, knownAt: live.publishedAt, evidenceLabels: true }),
      ).toEqual(plain);
      expect(await runCommand("note.history", { id: live.id }, ana)).toEqual({
        ok: true,
        result: { versions: [plain] },
      });
      expect(await runCommand("note.list", {}, ana)).toEqual({
        ok: true,
        result: { notes: [plain], more: false },
      });
      expect(await readNotes(sam)).toEqual([plain]);
      expect(
        await runCommand("note.publish", { id: next.id, revision: next.revision }, sam),
      ).toMatchObject(MISSING);
      expect((await view(sam, "note.revise", { ...exact, ...words })).evidence).toBeUndefined();
      expect(await runCommand("note.create", { ...words, evidence }, sam)).toMatchObject(MISSING);
    },
  ],
  [
    "cites the action log, showing each entry only to those who may see it",
    async (started) => {
      const { workspace, stores } = await started();
      const sam = await workspace.as(SAM);
      await publish(sam, { title: "A note", text: "First." });
      const [published] = (await stores.audit?.list({})) ?? [];
      const id = published?.operation ?? "";
      const work: Entry = {
        ...{ id: "r_1", task: "command:load.start", person: LI, by: SAM },
        ...{ at: "2026-11-18T14:00:00.000Z", approvedBy: LI },
      };
      const as = async (email: string) => {
        const context = await workspace.as(email);
        const audit = context.audit ?? memoryAudit();
        const entries = async (ids: readonly string[]) => [
          ...(await audit.entries(ids)),
          ...(ids.includes(work.id) ? [work] : []),
        ];
        return { ...context, audit: { ...audit, entries } };
      };
      const evidence: EvidenceLink[] = [
        { relation: "supports", kind: "action", id },
        { relation: "supports", kind: "action", id: work.id },
      ];
      const note = await publish(await as(SAM), { title: "A note", text: "Why.", evidence });
      const labels = async (email: string) =>
        (await view(await as(email), "note.get", { id: note.id, evidenceLabels: true }))
          .evidenceLabels;
      const day = published?.at.slice(0, 10) ?? "";
      const own = `note.publish, ${SAM}, ${day}`;
      const approved = `load.start, approved by ${LI}, 2026-11-18`;
      expect(await labels(SAM)).toEqual([own, approved]);
      expect(await labels(MAYA)).toEqual([own, approved]);
      expect(await labels(OMAR)).toEqual([own]);
      expect(await labels(LI)).toEqual([approved]);
      expect(await labels(ANA)).toBeUndefined();
      const cite = async (link: object) =>
        runCommand(
          "note.create",
          { title: "A note", text: "Mine.", evidence: [link] },
          await as(ANA),
        );
      expect(await cite({ ...evidence[0] })).toMatchObject(MISSING);
      expect(await cite({ ...evidence[0], id: "gone" })).toMatchObject(MISSING);
      const down = await as(SAM);
      down.audit.entries = async () => Promise.reject(new Error("down"));
      expect((await view(down, "note.get", { id: note.id })).evidence).toBeUndefined();
      const again = { id: note.id, revision: note.revision, title: "A note", text: "Why, again." };
      expect(await runCommand("note.revise", again, down)).toMatchObject(UNCHECKED);
    },
  ],
  [
    "retries a lost publication reply without recording the evidence twice, and revises without rewriting it",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const store = sam.notes;
      if (!store) {
        throw new Error("Expected a note store");
      }
      const target = await publish(sam, { title: "A note", text: "First report." });
      const evidence: EvidenceLink[] = [
        { kind: "note", relation: "supports", id: target.id, revision: target.revision },
      ];
      const { id, revision } = await view(sam, "note.create", {
        title: "A note",
        text: "One.",
        evidence,
        corrects: refOf(target),
      });
      const lost: Context = {
        ...sam,
        notes: {
          ...store,
          save: async (workspaceId, save) => {
            await store.save(workspaceId, save);
            throw new Error("lost after save");
          },
        },
      };
      const error = await rejectionOf(runCommand("note.publish", { id, revision }, lost));
      expect(error.message).toContain("lost after save");
      const retried = await view(sam, "note.publish", { id, revision });
      expect(retried.evidence).toEqual(evidence);
      expect((await view(sam, "note.get", refOf(target))).correctedBy?.map(refOf)).toEqual([
        { id, revision },
      ]);
      const [record] = await store.find(target.subjects[0]?.id ?? "", { ids: [id] });
      expect(record?.actions).toHaveLength(1);
      const next = await view(sam, "note.revise", {
        id,
        revision,
        title: "A note",
        text: "Two.",
        evidence: [],
      });
      const updated = await view(sam, "note.publish", { id, revision: next.revision });
      expect(updated.evidence).toBeUndefined();
      expect((await view(sam, "note.get", refOf(target))).correctedBy?.map(refOf)).toEqual([
        refOf(updated),
      ]);
      expect(
        (await readNotes(sam, { knownAt: retried.publishedAt ?? "" }))[0]?.correctedBy?.map(refOf),
      ).toEqual([{ id, revision }]);
      expect(await view(sam, "note.get", { id, knownAt: retried.publishedAt })).toEqual(retried);
      expect(await runCommand("note.history", { id }, sam)).toEqual({
        ok: true,
        result: { versions: [updated, { ...retried, state: "replaced" }] },
      });
    },
  ],
  [
    "refuses drafts, duplicate targets, extra data and excessive evidence",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const text = "No citations yet.";
      const { id, revision } = await view(sam, "note.create", { title: "A note", text });
      const link = { kind: "note", relation: "supports", id, revision };
      const cite = async (evidence: object[]) =>
        runCommand("note.create", { title: "A note", text, evidence }, sam);
      expect(await cite([link])).toMatchObject(MISSING);
      await view(sam, "note.publish", { id, revision });
      for (const evidence of [
        [link, link],
        [link, { ...link, relation: "contradicts" }],
        [{ ...link, title: text }],
        Array.from({ length: 21 }, () => link),
      ]) {
        expect(await cite(evidence)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
      }
    },
  ],
  [
    "lets a signed-in viewer publish what they wrote, to those with access to what it is about",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const text = "We keep this dashboard small because the CEO reads it on her phone.";
      const draft = await view(sam, "note.create", { title: "A note", text, subjects: [APP] });
      expect(draft).toMatchObject({ state: "draft", text, author: SAM, subjects: [APP] });
      const { id, revision } = draft;
      for (const other of [MAYA, OMAR, NIA, LI]) {
        await hiddenFrom(await workspace.as(other), draft);
      }
      const listed = await runCommand("note.list", { show: "mine" }, sam);
      expect(listed).toMatchObject({ result: { notes: [{ id, state: "draft" }] } });
      const published = await view(sam, "note.publish", { id, revision });
      expect(published).toMatchObject({ state: "published", revision, author: SAM });
      expect(await view(await workspace.as(LI), "note.get", { id })).toEqual(published);
      await hiddenFrom(await workspace.as(ANA), draft);
      // Publishing the version that is already live again changes nothing.
      expect(await view(sam, "note.publish", { id, revision })).toEqual(published);
      const history = await runCommand("note.history", { id }, sam);
      expect(history).toMatchObject({ result: { versions: [published] } });
    },
  ],

  [
    "defaults to the workspace, which everyone in it reads",
    async (started) => {
      const { workspace } = await started();
      const note = await publish(await workspace.as(SAM), {
        title: "A note",
        text: "The drop is on Thursdays.",
      });
      expect(note.subjects).toMatchObject([{ kind: "workspace" }]);
      const context = await workspace.as(ANA);
      expect(await runCommand("note.list", {}, context)).toMatchObject({
        result: { notes: [{ id: note.id }], more: false },
      });
    },
  ],

  [
    "needs access to every subject, whichever one is missing",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const ana = await workspace.as(ANA);
      const about = { subjects: [COUNT] };
      const count = await runCommand("subject.resolve", COUNT, ana);
      const { id } = Value.Parse(SubjectRef, Value.Clean(SubjectRef, count.ok && count.result));
      const query = { subjects: [{ kind: "member", id }] };
      const visible = await publish(sam, {
        title: "A note",
        text: "Orders exclude cancelled ones.",
        ...about,
      });
      const before = await runCommand("note.list", query, ana);
      expect(before).toMatchObject({ result: { notes: [{ id: visible.id }] } });
      // Ana reads orders.count, but not the app, or the cost of goods.
      const withApp = await publish(sam, {
        title: "A note",
        text: "Explains the app.",
        subjects: [COUNT, APP],
      });
      const withCogs = await publish(sam, {
        title: "A note",
        text: "Explains cost.",
        subjects: [COGS, COUNT],
      });
      for (const hidden of [withApp, withCogs]) {
        const { id: note, revision } = hidden;
        expect(await runCommand("note.get", { id: note, revision }, ana)).toMatchObject(MISSING);
        expect(await runCommand("note.history", { id: note }, ana)).toMatchObject(MISSING);
      }
      // Byte for byte what she was told before either existed.
      expect(await runCommand("note.list", query, ana)).toEqual(before);
      expect(
        await runCommand(
          "note.create",
          { title: "A note", text: "x", subjects: [COUNT, APP] },
          ana,
        ),
      ).toEqual(
        await runCommand(
          "note.create",
          { title: "A note", text: "x", subjects: [COUNT, { kind: "app", name: "nothing" }] },
          ana,
        ),
      );
      expect(await runCommand("note.list", query, sam)).toMatchObject({
        result: { notes: [{ id: visible.id }, { id: withApp.id }, { id: withCogs.id }] },
      });
    },
  ],

  [
    "closes a note, its history and its own author's draft when access is lost",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const note = await publish(sam, {
        title: "A note",
        text: "Finance reads this.",
        subjects: [APP],
      });
      const { id, revision } = note;
      const draft = await view(sam, "note.revise", {
        id,
        revision,
        title: "A note",
        text: "Finance reads that.",
      });
      await access(workspace, { op: "group.remove_people", group: "finance", people: [SAM] });
      // The context opened before the change must not keep the old access.
      for (const context of [sam, await workspace.as(SAM)]) {
        await hiddenFrom(context, note);
        await hiddenFrom(context, draft);
        const knownAt = "2999-01-01T00:00:00Z";
        expect(await runCommand("note.get", { id, knownAt }, context)).toMatchObject(MISSING);
        expect(await runCommand("note.list", { knownAt }, context)).toMatchObject({
          result: { notes: [] },
        });
      }
      expect(await view(await workspace.as(LI), "note.get", { id })).toMatchObject({ revision });
    },
  ],

  [
    "stays the workspace's when its author leaves, and never passes to a reused email",
    async (started) => {
      const { workspace } = await started();
      const note = await publish(await workspace.as(SAM), {
        title: "A note",
        text: "Sam saw this.",
      });
      const own = await view(await workspace.as(SAM), "note.create", {
        title: "A note",
        text: "Sam's draft.",
      });
      const { id, revision } = note;
      await access(workspace, { op: "person.remove", email: SAM });
      expect(await view(await workspace.as(ANA), "note.get", { id })).toEqual(note);
      await access(workspace, { op: "person.add", email: SAM, role: "developer" });
      const stranger = await workspace.as(SAM);
      expect(await view(stranger, "note.get", { id })).toMatchObject({ author: SAM });
      const change = { id, revision, title: "A note", text: "Not Sam's words." };
      expect(await runCommand("note.revise", change, stranger)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
      const exact = { id: own.id, revision: own.revision };
      expect(await runCommand("note.get", exact, stranger)).toMatchObject(MISSING);
      expect(await runCommand("note.publish", exact, stranger)).toMatchObject(MISSING);
      expect(await runCommand("note.list", { show: "mine" }, stranger)).toMatchObject({
        result: { notes: [] },
      });
    },
  ],

  [
    "hides a removed subject's notes from everyone, and never gives them to its replacement",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const note = await publish(sam, {
        title: "A note",
        text: "About the first app.",
        subjects: [APP, COUNT],
      });
      const correction = await publish(sam, {
        title: "A note",
        text: "A fix.",
        corrects: refOf(note),
      });
      const folder = join(workspace.repoDir, "apps", "sales");
      const id = await readFile(join(folder, "subject.id"), "utf8");
      const app = await readFile(join(folder, "app.yaml"), "utf8");
      await rm(join(folder, "subject.id"));
      await rm(join(folder, "app.yaml"));
      for (const email of [SAM, MAYA, OMAR]) {
        await hiddenFrom(await workspace.as(email), note);
      }
      await writeFile(join(folder, "app.yaml"), app);
      await hiddenFrom(sam, note);
      await writeFile(join(folder, "subject.id"), `${newSubjectId()}\n`);
      await hiddenFrom(sam, note);
      await hiddenFrom(sam, correction);
      // The same definition brought back with its own identity is the same subject.
      await writeFile(join(folder, "subject.id"), id);
      expect((await view(sam, "note.get", { id: note.id })).correctedBy?.map(refOf)).toEqual([
        refOf(correction),
      ]);
    },
  ],

  [
    "only lets an author change their own words, and keeps the live version until they publish",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const first = await publish(sam, {
        title: "A note",
        text: "First.",
        effective: { from: "2026-03-03" },
      });
      const { id } = first;
      const change = { id, revision: first.revision, title: "A note", text: "Second." };
      for (const other of [MAYA, OMAR, LI]) {
        const context = await workspace.as(other);
        expect(await runCommand("note.revise", change, context)).toMatchObject({
          ok: false,
          error: { code: "forbidden" },
        });
      }
      const second = await view(sam, "note.revise", change);
      expect(second).toMatchObject({ state: "draft", effective: { from: "2026-03-03" } });
      const li = await workspace.as(LI);
      expect(await view(li, "note.get", { id })).toEqual(first);
      const hidden = { id, revision: second.revision };
      expect(await runCommand("note.get", hidden, li)).toMatchObject(MISSING);
      expect(await runCommand("note.publish", hidden, li)).toMatchObject(MISSING);
      expect(await runCommand("note.history", { id }, li)).toMatchObject({
        result: { versions: [first] },
      });
      await view(sam, "note.publish", { id, revision: second.revision });
      expect(await runCommand("note.history", { id }, li)).toMatchObject({
        result: { versions: [{ text: "Second." }, { text: "First.", state: "replaced" }] },
      });
    },
  ],

  [
    "refuses a draft written to replace something that is no longer live",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const { id, revision } = await publish(sam, { title: "A note", text: "One." });
      const left = await view(sam, "note.revise", {
        id,
        revision,
        title: "A note",
        text: "Two, from here.",
      });
      const right = await view(sam, "note.revise", {
        id,
        revision,
        title: "A note",
        text: "Two, from there.",
      });
      await view(sam, "note.publish", { id, revision: right.revision });
      const conflict = { ok: false, error: { code: "conflict" } };
      for (const stale of [left.revision, revision]) {
        expect(await runCommand("note.publish", { id, revision: stale }, sam)).toMatchObject(
          conflict,
        );
      }
      expect(await view(sam, "note.get", { id })).toMatchObject({ text: "Two, from there." });
      const drafts = [];
      for (const text of ["Three.", "Trois."]) {
        drafts.push(
          await view(sam, "note.revise", { id, revision: right.revision, title: "A note", text }),
        );
      }
      const replies = await Promise.all(
        drafts.map(async (draft) =>
          runCommand("note.publish", { id, revision: draft.revision }, sam),
        ),
      );
      const won = replies.findIndex((reply) => reply.ok);
      expect(replies.filter((reply) => reply.ok)).toHaveLength(1);
      expect(replies.filter((reply) => !reply.ok)).toMatchObject([conflict]);
      expect(await view(sam, "note.get", { id })).toMatchObject({
        revision: drafts[won]?.revision,
      });
    },
  ],

  [
    "keeps a renamed app's notes with it, and out of a new app in its old name",
    async (started) => {
      const { workspace } = await started();
      const { repoDir } = workspace;
      const sam = await workspace.as(SAM);
      const note = await publish(sam, {
        title: "A note",
        text: "Small on purpose.",
        subjects: [APP],
      });
      const sales = await readFile(join(repoDir, "apps/sales/app.yaml"), "utf8");
      await rename(join(repoDir, "apps/sales"), join(repoDir, "apps/orders"));
      await edit(repoDir, "apps/orders/app.yaml", /id: sales/u, "id: orders");
      await mkdir(join(repoDir, "apps/sales"));
      await writeFile(join(repoDir, "apps/sales/app.yaml"), sales);
      await commitAll(repoDir, "Rename sales, and make another");
      const ready = await runCommand("subject.initialize", {}, await workspace.as(MAYA));
      expect(ready).toMatchObject({ ok: true });
      const replacement = await publish(sam, {
        title: "A note",
        text: "The new one.",
        subjects: [APP],
      });
      const [old, current] = [note.subjects, replacement.subjects];
      expect(await view(await workspace.as(LI), "note.get", { id: note.id })).toMatchObject({
        subjects: [{ kind: "app", name: "orders" }],
      });
      for (const [subjects, id] of [
        [old, note.id],
        [current, replacement.id],
      ] as const) {
        const query = {
          subjects: subjects.map(({ kind, id: subject }) => ({ kind, id: subject })),
        };
        const listed = await runCommand("note.list", query, sam);
        expect(listed).toMatchObject({ result: { notes: [{ id }], more: false } });
      }
      await hiddenFrom(await workspace.as(ANA), note);
    },
  ],

  [
    "keeps a note it can't check during a Cube outage from affecting any other",
    async (started) => {
      const { stores, workspace } = await started();
      const sam = await workspace.as(SAM);
      const plain = await publish(sam, { title: "A note", text: "The drop is on Thursdays." });
      const live = await workspace.as(ANA);
      // Nothing listens on port 1, so every question this context asks Cube fails.
      const cube = { ...live.cube, apiUrl: "http://127.0.0.1:1/cubejs-api/v1", metas: new Map() };
      const told: unknown[][] = [];
      // The server's context says it once however often it is told, so wrap the same way here.
      const watched = async () =>
        contextFor({ repoDir: workspace.repoDir, cube, auth: AUTH }, ANA, SESSION, {
          stores,
          reportNoteAccess: (...said: unknown[]) => told.push(said),
        });
      const ana = await watched();
      const before = await runCommand("note.list", {}, ana);
      expect(before).toMatchObject({ ok: true, result: { notes: [{ id: plain.id }] } });
      const hidden = await publish(sam, { title: "A note", text: "Costs rose.", subjects: [COGS] });
      expect(told).toEqual([]);
      await publish(sam, { title: "A note", text: "Costs fell.", subjects: [COGS] });
      expect(await runCommand("note.list", {}, ana)).toEqual(before);
      expect(await runCommand("note.list", {}, ana)).toEqual(before);
      // Once for the request, with nothing about which note or why.
      expect(told).toEqual([[]]);
      expect(await runCommand("note.list", {}, await watched())).toEqual(before);
      expect(told).toEqual([[], []]);
      for (const name of ["note.get", "note.history"]) {
        const unknown = await runCommand(name, { id: newSubjectId() }, ana);
        expect(unknown).toMatchObject(MISSING);
        expect(await runCommand(name, { id: hidden.id }, ana)).toEqual(unknown);
      }
    },
  ],

  [
    "refuses text no database can keep as written, and saves none of it",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const whole = "Tide \u{1F30A} turns.";
      const { id, revision } = await view(sam, "note.create", { title: "A note", text: whole });
      const listed = await runCommand("note.list", { show: "mine" }, sam);
      const invalid = { ok: false, error: { code: "invalid_input" } };
      for (const text of ["a\u0000b", "a\uD800b", "a\uDC00"]) {
        expect(await runCommand("note.create", { title: "A note", text }, sam)).toMatchObject(
          invalid,
        );
        const change = { id, revision, title: "A note", text };
        expect(await runCommand("note.revise", change, sam)).toMatchObject(invalid);
      }
      expect(await runCommand("note.list", { show: "mine" }, sam)).toEqual(listed);
      expect(await view(sam, "note.get", { id })).toMatchObject({ text: whole, revision });
    },
  ],

  [
    "pages through what the reader may see, and never counts the rest",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      for (let n = 0; n < 51; n += 1) {
        await publish(sam, { title: "A note", text: `Note ${String(n)}.` });
      }
      const hidden = await publish(sam, {
        title: "A note",
        text: "Finance only.",
        subjects: [APP],
      });
      const page = async (context: Context, after?: string) => {
        const reply = await runCommand("note.list", after === undefined ? {} : { after }, context);
        return Value.Parse(NotePage, reply.ok ? reply.result : reply);
      };
      const ana = await workspace.as(ANA);
      const first = await page(ana);
      expect([first.notes.length, first.more]).toEqual([50, true]);
      const second = await page(ana, first.notes.at(-1)?.id);
      expect([second.notes.length, second.more]).toEqual([1, false]);
      expect((await page(sam, first.notes.at(-1)?.id)).notes).toHaveLength(2);
      // A hidden note and one that never was give the same answer.
      const [after, unknown] = await Promise.all(
        [hidden.id, newSubjectId()].map(async (id) => runCommand("note.list", { after: id }, ana)),
      );
      expect(after).toMatchObject(MISSING);
      expect(after).toEqual(unknown);
    },
  ],

  [
    "tells what a note is about apart from when it was written",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const effective = { from: "2026-03-03", to: "2026-03-07" };
      const text = "We think the March sale pulled orders forward.";
      const first = await publish(sam, { title: "A note", text, effective });
      const { id, revision } = first;
      const revised = await view(sam, "note.revise", {
        id,
        revision,
        title: "A note",
        text: "It did.",
        effective,
      });
      await view(sam, "note.publish", { id, revision: revised.revision });
      const found = async (query: object) => {
        const reply = await runCommand("note.list", query, sam);
        return reply.ok ? reply.result : reply;
      };
      const none = { notes: [], more: false };
      expect(await found({ at: "2026-03-07" })).toMatchObject({ notes: [{ text: "It did." }] });
      expect(await found({ at: "2026-03-08" })).toEqual(none);
      expect(await found({ at: "2026-03-07", knownAt: "2000-01-01T00:00:00Z" })).toEqual(none);
      const then = first.publishedAt ?? "";
      expect(await found({ at: "2026-03-03", knownAt: then })).toMatchObject({
        notes: [{ text, state: "published", recordedAt: first.recordedAt }],
      });
      expect(await view(sam, "note.get", { id, knownAt: then })).toMatchObject({ text });
      const before = new Date(Date.parse(first.recordedAt) - 1).toISOString();
      expect(await runCommand("note.get", { id, knownAt: before }, sam)).toEqual(
        await runCommand("note.get", { id: newSubjectId() }, sam),
      );
      for (const wrong of [{ at: "2026-02-30" }, { knownAt: "2026-06-10T99:00:00Z" }]) {
        expect(await runCommand("note.list", wrong, sam)).toMatchObject({
          ok: false,
          error: { code: "invalid_input" },
        });
      }
      const backwards = {
        title: "A note",
        text,
        effective: { from: "2026-03-07", to: "2026-03-03" },
      };
      expect(await runCommand("note.create", backwards, sam)).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    },
  ],

  [
    "masks contact details for a model, and won't let its placeholders overwrite them",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const chat = await workspace.as(SAM, { surface: CHAT });
      const text = "Call the printer at 555-123-4567 or write to ink@example.com.";
      const { id, revision } = await publish(sam, { title: "A note", text });
      const masked = "Call the printer at [phone] or write to [email].";
      expect(await view(chat, "note.get", { id })).toMatchObject({
        title: "A note",
        text: masked,
        author: "[email]",
      });
      // The interface other code reads through masks too, without the command layer around it.
      expect(await readNotes(chat)).toMatchObject([{ text: masked, author: "[email]" }]);
      const change = { id, revision, title: "A note", text: `${masked} Ask first.` };
      expect(await runCommand("note.revise", change, chat)).toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
      expect(await view(sam, "note.get", { id })).toMatchObject({ text, revision });
      await edit(
        workspace.repoDir,
        "access.yaml",
        /(sam@acme\.com,\s+role: viewer,)/u,
        "$1 scopes: [pii],",
      );
      const seeing = await workspace.as(SAM, { surface: CHAT });
      expect(await view(seeing, "note.get", { id })).toMatchObject({ text });
      expect(await runCommand("note.revise", change, seeing)).toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
      const plain = await publish(sam, { title: "A note", text: "Use [email] in the template." });
      expect(
        await view(seeing, "note.revise", {
          id: plain.id,
          revision: plain.revision,
          title: "A note",
          text: "Use [phone] in the template.",
        }),
      ).toMatchObject({ text: "Use [phone] in the template." });
    },
  ],

  [
    "protects the published note even when an intermediate draft removed the contacts",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const chat = await workspace.as(SAM, { surface: CHAT });
      const original = "Contact jules@example.org.";
      const { id, revision } = await publish(sam, { title: "A note", text: original });
      const text = "Use the help desk.";
      const draft = await view(chat, "note.revise", { id, revision, title: "A note", text });
      const masked = { id, revision: draft.revision, title: "A note", text: "Contact [email]." };
      for (const surface of [CHAT, { name: "schedule" }] as const) {
        const context = await workspace.as(SAM, { surface });
        expect(await runCommand("note.revise", masked, context)).toMatchObject({
          ok: false,
          error: { code: "conflict" },
        });
      }
      expect(await view(sam, "note.get", { id })).toMatchObject({ text: original });
      expect(await view(sam, "note.publish", { id, revision: draft.revision })).toMatchObject({
        title: "A note",
        text,
      });
    },
  ],

  [
    "publishes nothing the audit log can't record, while private drafting goes on",
    async (started) => {
      const { stores, workspace } = await started();
      const sam = await workspace.as(SAM);
      const { id, revision } = await publish(sam, { title: "A note", text: "Recorded." });
      const down: Context = {
        ...sam,
        audit: {
          ...memoryAudit(),
          authorize: async () => Promise.reject(new Error("down")),
          finish: async () => Promise.reject(new Error("down")),
          list: async () => Promise.reject(new Error("down")),
        },
      };
      const draft = await view(down, "note.revise", {
        id,
        revision,
        title: "A note",
        text: "Unrecorded.",
        evidence: [{ kind: "note", id, revision, relation: "supports" }],
      });
      const next = { id, revision: draft.revision };
      for (const context of [down, { ...sam, audit: undefined }]) {
        expect(await runCommand("note.publish", next, context)).toMatchObject({ ok: false });
        expect(await view(sam, "note.get", { id })).toMatchObject({ revision, text: "Recorded." });
      }
      await view(sam, "note.publish", next);
      const recorded = (await stores.audit?.list({}))?.map(({ command }) => command);
      expect(recorded?.filter((command) => command.startsWith("note."))).toEqual([
        "note.publish",
        "note.publish",
      ]);
    },
  ],

  [
    "keeps each workspace's notes apart in one database, even with every other ID the same",
    async (started, bare) => {
      const { stores, workspace } = await started();
      const note = await publish(await workspace.as(SAM), {
        title: "A note",
        text: "Acme only.",
        subjects: [APP, COUNT],
      });
      const draft = await view(await workspace.as(SAM), "note.create", {
        title: "A note",
        text: "Acme's draft.",
        subjects: [APP],
      });
      const { fake } = await bare();
      const other = workspaceOf(workspace.repoDir, fake, { stores });
      const own = /workspaceId: *(\S+)/u.exec(
        await readFile(join(workspace.repoDir, "access.yaml"), "utf8"),
      )?.[1];
      await edit(
        workspace.repoDir,
        "access.yaml",
        /workspaceId: *\S+/u,
        `workspaceId: ${newSubjectId()}`,
      );
      const sam = await other.as(SAM);
      await hiddenFrom(sam, note);
      await hiddenFrom(sam, draft);
      await hiddenFrom(await other.as(MAYA), note);
      await edit(
        workspace.repoDir,
        "access.yaml",
        /workspaceId: *\S+/u,
        `workspaceId: ${own ?? ""}`,
      );
      expect(await view(await workspace.as(SAM), "note.get", { id: note.id })).toEqual(note);
    },
  ],

  [
    "refuses until people and the workspace have stable IDs, saying who can fix it",
    async (_started, bare) => {
      const { fake, stores } = await bare();
      const workspace = workspaceOf(await noteRepo(), fake, { stores });
      const context = await workspace.as(SAM);
      for (const [name, input] of [
        ["note.create", { title: "A note", text: "Too early." }],
        ["note.list", {}],
      ] as const) {
        const reply = await runCommand(name, input, context);
        expect(reply).toMatchObject({ ok: false, error: { code: "not_set_up" } });
        expect(JSON.stringify(reply)).toContain("subject.initialize");
      }
    },
  ],

  [
    "takes only a real sign-in or the operator's CLI, never a person someone picked",
    async (started) => {
      const { workspace } = await started();
      const signedIn: Surface[] = [
        SESSION,
        { name: "cli", via: "process", scope: "write" },
        { name: "cli", via: "operator", scope: "write" },
        { name: "cli", via: "signin", scope: "write" },
        CHAT,
      ];
      for (const surface of signedIn) {
        const context = await workspace.as(SAM, { surface });
        expect(
          await runCommand("note.create", { title: "A note", text: "Mine." }, context),
        ).toMatchObject({
          ok: true,
        });
      }
      // On this stack anyone at the machine may pick a person, even though others sign in.
      const both = { ...(await workspace.as(SAM)), pickerEnabled: true };
      const picked: Surface[] = [
        { name: "web", via: "picker" },
        CHAT,
        { name: "mcp", scope: "write" },
        { name: "sandbox", within: { name: "web", via: "picker" } },
        { name: "web", via: "render" },
      ];
      for (const surface of picked) {
        expect(await runCommand("note.list", {}, { ...both, surface })).toMatchObject({
          ok: false,
          error: { code: "forbidden" },
        });
      }
      expect(await runCommand("note.list", {}, both)).toMatchObject({ ok: true });
    },
  ],

  [
    "withdraws a published note from current answers while keeping permitted history",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const first = await publish(sam, { title: "A note", text: "First estimate." });
      const second = await view(sam, "note.revise", {
        id: first.id,
        revision: first.revision,
        title: "A note",
        text: "Second estimate.",
      });
      await view(sam, "note.publish", { id: first.id, revision: second.revision });
      // Author withdraws the live revision; exact retry is idempotent.
      const withdrawn = await view(sam, "note.withdraw", {
        id: first.id,
        revision: second.revision,
      });
      expect(withdrawn).toMatchObject({
        id: first.id,
        revision: second.revision,
        state: "withdrawn",
        withdrawn: { by: SAM },
      });
      expect(await view(sam, "note.withdraw", { id: first.id, revision: second.revision })).toEqual(
        withdrawn,
      );
      // Gone from current list and readNotes, but present in history, note.get and earlier knownAt.
      expect(await runCommand("note.list", {}, li)).toMatchObject({
        ok: true,
        result: { notes: [], more: false },
      });
      expect(await readNotes(li)).toEqual([]);
      expect(await view(li, "note.get", { id: first.id })).toEqual(withdrawn);
      expect(await runCommand("note.history", { id: first.id }, li)).toMatchObject({
        ok: true,
        result: {
          versions: [
            { revision: second.revision, state: "withdrawn", withdrawn: { by: SAM } },
            { revision: first.revision, state: "replaced" },
          ],
        },
      });
      const publishedBefore = (await view(li, "note.get", { id: first.id })).publishedAt;
      expect(await runCommand("note.list", { knownAt: publishedBefore }, li)).toMatchObject({
        ok: true,
        result: { notes: [{ id: first.id, revision: second.revision, state: "published" }] },
      });
    },
  ],

  [
    "lets only the author or an admin withdraw a live note, masks withdrawn.by, and blocks further writes",
    async (started) => {
      const { workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const maya = await workspace.as(MAYA);
      const first = await publish(sam, { title: "A note", text: "First." });
      const second = await view(sam, "note.revise", {
        id: first.id,
        revision: first.revision,
        title: "A note",
        text: "Second.",
      });
      await view(sam, "note.publish", { id: first.id, revision: second.revision });
      const draft = await view(sam, "note.create", { title: "A note", text: "Private draft." });
      expect(
        await runCommand("note.withdraw", { id: first.id, revision: second.revision }, li),
      ).toMatchObject({ ok: false, error: { code: "forbidden" } });
      expect(
        await runCommand("note.withdraw", { id: draft.id, revision: draft.revision }, maya),
      ).toMatchObject(MISSING);
      expect(
        await runCommand("note.withdraw", { id: draft.id, revision: draft.revision }, sam),
      ).toMatchObject({ ok: false, error: { code: "conflict" } });
      expect(
        await runCommand("note.withdraw", { id: first.id, revision: first.revision }, sam),
      ).toMatchObject({ ok: false, error: { code: "conflict" } });
      await view(maya, "note.withdraw", { id: first.id, revision: second.revision });
      expect(
        await view(await workspace.as(LI, { surface: CHAT }), "note.get", { id: first.id }),
      ).toMatchObject({ state: "withdrawn", withdrawn: { by: "[email]" } });
      const other = await publish(li, { title: "A note", text: "Replacement." });
      expect(
        await runCommand(
          "note.revise",
          { id: first.id, revision: second.revision, title: "A note", text: "Again." },
          sam,
        ),
      ).toMatchObject({ ok: false, error: { code: "conflict" } });
      expect(
        await runCommand(
          "note.supersede",
          {
            original: { id: first.id, revision: second.revision },
            replacement: { id: other.id, revision: other.revision },
          },
          maya,
        ),
      ).toMatchObject({ ok: false, error: { code: "conflict" } });
      expect(
        await runCommand(
          "note.create",
          {
            title: "A note",
            text: "Too late.",
            corrects: { id: first.id, revision: second.revision },
          },
          li,
        ),
      ).toMatchObject({ ok: false, error: { code: "not_found" } });
    },
  ],

  [
    "hides a withdrawn correction from current reads while keeping it at earlier knownAt, and allows withdrawal during an audit outage",
    async (started) => {
      const { stores, workspace } = await started();
      const sam = await workspace.as(SAM);
      const li = await workspace.as(LI);
      const original = await publish(sam, { title: "A note", text: "Original claim." });
      const fix = await publish(li, {
        title: "A note",
        text: "Actually higher.",
        corrects: { id: original.id, revision: original.revision },
      });
      expect(await view(sam, "note.get", { id: original.id })).toMatchObject({
        correctedBy: [{ id: fix.id, revision: fix.revision }],
      });
      // Withdraw the correction during an audit outage: removal still goes through.
      const losses: unknown[] = [];
      const brokenAudit = {
        ...stores,
        audit: {
          ...memoryAudit(),
          authorize: async () => Promise.reject(new Error("audit down")),
        },
      };
      const liOutage = await contextFor(
        { repoDir: workspace.repoDir, cube: li.cube, auth: AUTH },
        LI,
        SESSION,
        { stores: brokenAudit, reportAuditLoss: (loss) => losses.push(loss) },
      );
      const gone = await view(liOutage, "note.withdraw", { id: fix.id, revision: fix.revision });
      expect(gone).toMatchObject({ state: "withdrawn", withdrawn: { by: LI } });
      expect(losses).toMatchObject([{ command: "note.withdraw", stage: "start" }]);
      expect((await view(sam, "note.get", { id: original.id })).correctedBy).toBeUndefined();
      expect(
        await view(sam, "note.get", { id: original.id, knownAt: fix.publishedAt }),
      ).toMatchObject({
        correctedBy: [{ id: fix.id, revision: fix.revision }],
      });
    },
  ],

  [
    "erases a note's text, days, evidence and stored work copies while leaving a content-free record",
    async (started) => {
      const { stores, workspace } = await started();
      const sam = await workspace.as(SAM);
      const maya = await workspace.as(MAYA);
      const cited = await publish(sam, { title: "A note", text: "Supporting note." });
      const note = await publish(sam, {
        title: "A note",
        text: "Sensitive secret phrase.",
        effective: { from: "2026-03-01", to: "2026-03-31" },
        evidence: [{ kind: "note", id: cited.id, revision: cited.revision, relation: "supports" }],
      });
      await seedNoteWorkCopy(stores, note.id, "Sensitive secret phrase.");
      expect(
        await runCommand(
          "note.erase",
          { id: note.id, confirm: true },
          await workspace.as(MAYA, { surface: CHAT }),
        ),
      ).toMatchObject({ ok: false, error: { code: "unknown_command" } });
      expect(await runCommand("note.erase", { id: note.id, confirm: true }, sam)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
      const unknownId = newSubjectId();
      const missingReply = await runCommand("note.erase", { id: unknownId, confirm: true }, maya);
      const erasedReply = await runCommand("note.erase", { id: note.id, confirm: true }, maya);
      expect(missingReply).toMatchObject({ ok: true, result: { id: unknownId, erased: true } });
      expect(erasedReply).toMatchObject({ ok: true, result: { id: note.id, erased: true } });
      expect(await runCommand("note.erase", { id: note.id, confirm: true }, maya)).toEqual(
        erasedReply,
      );
      expect((await readNotes(sam)).map(({ id }) => id)).toEqual([cited.id]);
      expect(
        (await readNotes(sam, { knownAt: note.publishedAt ?? "" })).map(({ id }) => id),
      ).toEqual([cited.id]);
      const kept = await view(sam, "note.get", { id: note.id });
      expect(kept).toMatchObject({ state: "erased", text: "", erased: { by: MAYA } });
      expect(kept.effective).toBeUndefined();
      expect(kept.evidence).toBeUndefined();
      expect(JSON.stringify(await stores.work.read("run-note-copy"))).not.toContain(
        "Sensitive secret phrase.",
      );
    },
  ],
];

async function seedNoteWorkCopy(stores: Stores, noteId: string, phrase: string): Promise<void> {
  await stores.work.add(
    {
      id: "run-note-copy",
      task: "command:chat.call",
      input: { call: { command: "note.publish", input: JSON.stringify({ id: noteId }) } },
      title: null,
      work: null,
      person: SAM,
      askedBy: SAM,
      via: "person",
      origin: "chat:c1",
      parent: null,
      step: null,
      state: "done",
      due: null,
      question: null,
      yes: null,
      agreed: null,
      change: true,
      passed: true,
      began: true,
      stuck: false,
      poked: false,
      memo: null,
      result: { ok: true, result: `Published: ${noteId} ${phrase}` },
      error: null,
      tries: 1,
      holder: null,
      lease: null,
      created: "2026-03-01T00:00:00.000Z",
      updated: "2026-03-01T00:00:01.000Z",
      ended: "2026-03-01T00:00:01.000Z",
    },
    [],
  );
}

/** Registers the cases. `open` gives stores that hold no note of theirs yet. */
export function noteCases(
  fake: StartedCube,
  open: () => Promise<Stores>,
  cases: readonly Case[] = CASES,
): void {
  const bare = async (): Promise<Bare> => ({ fake, stores: await open() });
  const started = async (): Promise<Started> => {
    const stores = await open();
    return { stores, workspace: await initialized(fake, stores) };
  };
  for (const [name, run] of cases) {
    it(name, async () => run(started, bare));
  }
}
