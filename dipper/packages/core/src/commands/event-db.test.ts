import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { contextFor } from "../context.ts";
import { Event } from "../events/event.ts";
import { EVENTS_FILE } from "../events/file.ts";
import { NoteView } from "../notes/schema.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { validateRepo } from "../validate-repo.ts";

const AUTH = { secret: "s".repeat(32), databaseUrl: "postgres://unused" };
const CLI = { name: "cli" as const, via: "process" as const, scope: "write" as const };
const SESSION = { name: "web" as const, via: "session" as const };

const fake = fakeCube();
const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

async function setup() {
  const repoDir = await fixtureRepo();
  const stores = {
    ...memoryStores(
      (error) => {
        throw error;
      },
      { testAudit: true },
    ),
    notes: memoryNotes(),
  };
  const as = async (email: string, surface: typeof CLI | typeof SESSION = SESSION) =>
    contextFor({ repoDir, cube: fake.cube, auth: AUTH }, email, surface, { stores });
  const maya = await as("maya@acme.com", CLI);
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  return { repoDir, stores, as, maya };
}

function parseNote(reply: Awaited<ReturnType<typeof runCommand>>): NoteView {
  expect(reply.ok).toBe(true);
  if (!reply.ok || !Value.Check(NoteView, reply.result)) {
    throw new Error("Expected NoteView.");
  }
  return reply.result;
}

function firstEvent(reply: Awaited<ReturnType<typeof runCommand>>): Event {
  expect(reply.ok).toBe(true);
  if (!reply.ok || !Array.isArray(reply.result) || !Value.Check(Event, reply.result[0])) {
    throw new Error("Expected Event list.");
  }
  return reply.result[0];
}

describe("database business events and migration", () => {
  it("imports events.yaml as single authority and rejects leftover or altered files", async () => {
    const { repoDir, maya } = await setup();
    expect(await runCommand("event.import", {}, maya)).toMatchObject({
      ok: true,
      result: { alreadyImported: false, preview: true },
    });
    expect(await runCommand("event.import", { confirm: true }, maya)).toMatchObject({
      ok: true,
      result: { alreadyImported: false, fileRemoved: true, preview: false },
    });
    expect(await exists(join(repoDir, EVENTS_FILE))).toBe(false);
    expect(await runCommand("event.import", { confirm: true }, maya)).toMatchObject({
      ok: true,
      result: { imported: 0, alreadyImported: true, fileRemoved: false },
    });
    const published = firstEvent(await runCommand("event.list", {}, maya));
    await writeFile(join(repoDir, EVENTS_FILE), "[]\n", "utf8");
    expect(firstEvent(await runCommand("event.list", {}, maya))).toEqual(published);
    const reports = await validateRepo(maya);
    expect(reports.find((r) => r.file === EVENTS_FILE)?.problems[0]).toContain("imported");
    expect(await runCommand("event.import", { confirm: true }, maya)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  });

  it("moves event dates without rewriting linked notes, distinguishes reporter from actor, and enforces revisions", async () => {
    const { as, maya } = await setup();
    expect(await runCommand("event.import", { confirm: true }, maya)).toMatchObject({ ok: true });
    const sam = await as("sam@acme.com");
    const first = firstEvent(await runCommand("event.list", {}, sam));
    expect(first.subjectId).toBeDefined();
    expect(
      await runCommand("subject.resolve", { kind: "event", name: first.id }, sam),
    ).toMatchObject({
      ok: true,
      result: { kind: "event", id: first.subjectId },
    });
    const draft = parseNote(
      await runCommand(
        "note.create",
        { text: "Explains the sale.", subjects: [{ kind: "event", id: first.subjectId }] },
        sam,
      ),
    );
    await runCommand("note.publish", { id: draft.id, revision: draft.revision }, sam);
    const edit = {
      id: first.id,
      type: first.type,
      title: first.title,
      dates: { start: "2026-12-10" },
    };
    expect(await runCommand("event.publish", edit, maya)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(
      await runCommand("event.publish", { ...edit, revision: first.revision }, maya),
    ).toMatchObject({
      ok: true,
      result: {
        id: first.id,
        subjectId: first.subjectId,
        dates: { start: "2026-12-10" },
        added: first.added,
        updated: { by: "maya@acme.com" },
      },
    });
    expect(parseNote(await runCommand("note.get", { id: draft.id }, sam))).toMatchObject({
      id: draft.id,
      revision: draft.revision,
      text: "Explains the sale.",
    });
  });

  it("refuses to export over an events.yaml that still holds the events", async () => {
    const { repoDir, maya } = await setup();
    const file = join(repoDir, EVENTS_FILE);
    const before = await readFile(file, "utf8");
    const refused = { ok: false, error: { code: "conflict" } };
    expect(await runCommand("event.export", { confirm: true }, maya)).toMatchObject(refused);
    expect(await readFile(file, "utf8")).toBe(before);

    await runCommand("event.import", { confirm: true }, maya);
    await runCommand("event.export", { confirm: true }, maya);
    await writeFile(file, "[]\n");
    expect(await runCommand("event.export", { confirm: true }, maya)).toMatchObject(refused);
    expect(await readFile(file, "utf8")).toBe("[]\n");
  });

  it("exports database events back to events.yaml and restores file authority", async () => {
    const { repoDir, maya } = await setup();
    expect(await runCommand("event.import", { confirm: true }, maya)).toMatchObject({ ok: true });
    expect(await runCommand("event.export", { confirm: true }, maya)).toMatchObject({ ok: true });
    expect(await exists(join(repoDir, EVENTS_FILE))).toBe(true);
    await writeFile(join(repoDir, EVENTS_FILE), "[]\n");
    expect(await runCommand("event.list", {}, maya)).toMatchObject({ ok: true, result: [] });
  });
});
