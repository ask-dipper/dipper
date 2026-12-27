import { expect, it } from "bun:test";
import { contextFor, fieldsOf, fixtureRepo, memoryStores, runCommand } from "@dipper/core";
import { writePreview } from "../write-preview.ts";
import { batchProblem } from "./write-checks.ts";
import { writeQuestion } from "./wordings.ts";

const AUTH = { secret: "s".repeat(32), databaseUrl: "postgres://unused" };

type Stores = NonNullable<NonNullable<Parameters<typeof contextFor>[3]>["stores"]>;
type NoteStore = NonNullable<Stores["notes"]>;
type NoteRecord = Awaited<ReturnType<NoteStore["find"]>>[number];

function notesInMemory(): NoteStore {
  const notes = new Map<string, NoteRecord>();
  return {
    find: async (_workspace, { ids }) =>
      Promise.resolve([...notes.values()].filter((note) => ids?.includes(note.id) ?? true)),
    save: async (_workspace, { note, revision, action }) => {
      const at = new Date().toISOString();
      const before = notes.get(note.id) ?? { ...note, revisions: [], actions: [] };
      notes.set(note.id, {
        ...before,
        version: note.version + 1,
        revisions: before.revisions.concat(revision ? { ...revision, at } : []),
        actions: before.actions.concat(action ? { ...action, at } : []),
      });
      return Promise.resolve(true);
    },
  };
}

it("shows the exact words of a note before publishing, and nothing of one it can't read", async () => {
  const repoDir = await fixtureRepo();
  const stores: Stores = {
    ...memoryStores(
      (error) => {
        throw error;
      },
      { testAudit: true },
    ),
    notes: notesInMemory(),
  };
  const as = async (email: string, surface: Parameters<typeof contextFor>[2] = { name: "chat" }) =>
    contextFor(
      { repoDir, cube: { apiUrl: "http://localhost", secret: "test" }, auth: AUTH },
      email,
      surface,
      { stores },
    );
  // A viewer without the pii scope, so contact details are masked.
  const author = await as("sam@acme.com");
  // An admin adds the stable IDs from a terminal: chat doesn't offer it.
  const terminal = await as("maya@acme.com", { name: "cli", via: "process", scope: "write" });
  expect(await runCommand("subject.initialize", {}, terminal)).toMatchObject({ ok: true });
  const run = async (name: string, input: unknown) => {
    const reply = await runCommand(name, input, author);
    expect(reply).toMatchObject({ ok: true });
    const result = fieldsOf(reply.ok ? reply.result : {});
    return { id: result.get("id"), revision: result.get("revision") };
  };
  const first = await run("note.create", {
    text: "Keep it small.\n\n**Ask** jo@outside.example first.",
    effective: { from: "2026-06-01" },
  });
  const preview = await writePreview(author, "note.publish", first);
  const card = writeQuestion("note.publish", first, preview);
  expect(card.question).toBe("Publish this note?");
  expect(card.sends).toContain("About: workspace (workspace)");
  expect(card.sends).toContain("Days: from 2026-06-01");
  expect(card.sends).toContain("This is its first published version.");
  expect(card.sends).toContain("Keep it small.\n\n**Ask** ");
  expect(card.sends).not.toContain("jo@outside.example");

  await run("note.publish", first);
  const next = await run("note.revise", { ...first, text: "Keep it smaller.", effective: null });
  const second = await writePreview(author, "note.publish", next);
  expect(second.summary).toContain("Replaces the published version.");
  expect(second.summary).toContain("Days: none given");
  expect(second.summary).toEndWith("Keep it smaller.");

  // Don't substitute the current publication for a missing revision.
  const missing = await writePreview(author, "note.publish", { id: first.id });
  expect(missing.summary).toBeUndefined();

  // A draft is its author's alone, even from an admin.
  const other = await as("maya@acme.com");
  const hidden = await writePreview(other, "note.publish", next);
  expect(hidden.summary).toBeUndefined();

  // Several together would hide the words, so each is asked on its own.
  const calls = [first, next].map((input) => ({
    command: "note.publish",
    input,
  }));
  expect(batchProblem(author, calls)).toContain("on its own");
});
