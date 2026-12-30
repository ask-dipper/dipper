import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import type { Surface } from "../calls/caller.ts";
import { contextFor } from "../context.ts";
import { Event } from "../events/event.ts";
import { EVENTS_FILE } from "../events/file.ts";
import { NoteView } from "../notes/schema.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { revisionOf, termFile } from "../terms/file.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { validateRepo } from "../validate-repo.ts";

const AUTH = { secret: "s".repeat(32) };
const CLI = { name: "cli" as const, via: "process" as const, scope: "write" as const };
const SESSION = { name: "web" as const, via: "session" as const };

const fake = fakeCube();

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
  const as = async (email: string, surface: Surface = SESSION) =>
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

describe("database business events", () => {
  it("ignores an older Dipper's events.yaml and warns in workspace.validate", async () => {
    const { repoDir, maya } = await setup();
    expect(
      await runCommand(
        "event.publish",
        {
          id: "winter-sale",
          type: "promotion",
          title: "Winter sale",
          dates: { start: "2026-12-01" },
        },
        maya,
      ),
    ).toMatchObject({ ok: true });
    const published = firstEvent(await runCommand("event.list", {}, maya));
    await writeFile(join(repoDir, EVENTS_FILE), "[]\n", "utf8");
    expect(firstEvent(await runCommand("event.list", {}, maya))).toEqual(published);
    const reports = await validateRepo(maya);
    expect(reports.find((r) => r.file === EVENTS_FILE)?.warnings?.[0]).toContain("database");
  });

  it("moves event dates without rewriting linked notes, distinguishes reporter from actor, and enforces revisions", async () => {
    const { as, maya } = await setup();
    const priya = await as("priya@acme.com");
    const sam = await as("sam@acme.com");
    expect(
      await runCommand(
        "event.publish",
        {
          id: "spring-launch",
          type: "launch",
          title: "Spring launch",
          dates: { start: "2026-03-05" },
        },
        priya,
      ),
    ).toMatchObject({ ok: true });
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
        {
          title: "Why the sale",
          text: "Explains the sale.",
          subjects: [{ kind: "event", id: first.subjectId }],
        },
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
    const updated = await runCommand("event.publish", { ...edit, revision: first.revision }, maya);
    expect(updated).toMatchObject({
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
    const current = firstEvent(await runCommand("event.list", {}, maya));
    expect(await runCommand("event.remove", { id: current.id }, maya)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(
      await runCommand("event.remove", { id: current.id, revision: current.revision }, maya),
    ).toMatchObject({ ok: true, result: { id: current.id } });
    expect(await runCommand("event.list", {}, maya)).toMatchObject({ ok: true, result: [] });
  });

  it("keeps an event's topics, other names, and words, and saves nothing it couldn't read", async () => {
    const { maya, stores } = await setup();
    const event = {
      ...{ id: "spring", type: "launch", title: "Spring launch", dates: { start: "2026-03-05" } },
      ...{ topics: ["Spring collection"], aliases: ["Spring drop"], text: "# Why\n\nIt's spring." },
    };
    expect(await runCommand("event.preview", event, maya)).toMatchObject({
      result: { event, replaces: null },
    });
    for (const bad of [
      { title: "Two\nlines" },
      { title: " " },
      { text: " " },
      { topics: [""] },
      { scope: { sales_channel: ["x".repeat(70_000)] } },
    ]) {
      const refused = await runCommand("event.publish", { ...event, ...bad }, maya);
      expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
    expect(await runCommand("event.list", {}, maya)).toMatchObject({ result: [] });
    expect(await runCommand("event.publish", event, maya)).toMatchObject({ result: event });
    const { subjectId = "", revision } = firstEvent(await runCommand("event.list", {}, maya));
    const { topics: _topics, ...without } = event;
    const changed = await runCommand("event.publish", { ...without, revision }, maya);
    expect(changed).not.toHaveProperty("result.topics");
    expect(await stores.events?.list({ history: true, id: subjectId })).toMatchObject([
      { version: 2, body: { title: event.title } },
      { version: 1, body: { topics: event.topics } },
    ]);
  });

  it("refuses placeholder contact overwrites in event.publish from AI surfaces but allows web and CLI", async () => {
    const { as, maya } = await setup();
    const original = {
      id: "vendor-outage",
      type: "outage",
      title: "Outage reported by ops@vendor.example (555-234-5678)",
      dates: { start: "2026-12-01" },
    };
    expect(await runCommand("event.publish", original, maya)).toMatchObject({ ok: true });
    const saved = firstEvent(await runCommand("event.list", {}, maya));
    const masked = {
      ...original,
      title: "Outage reported by [email] ([phone])",
      revision: saved.revision,
    };

    const aiSurfaces: Surface[] = [
      { name: "chat" },
      { name: "mcp", profile: "analyst", scope: "write" },
      { name: "schedule" },
    ];
    const eventMessage: unknown = expect.stringContaining("event.list");
    for (const surface of aiSurfaces) {
      expect(
        await runCommand("event.publish", masked, await as("maya@acme.com", surface)),
      ).toMatchObject({
        ok: false,
        error: { code: "conflict", message: eventMessage },
      });
    }
    expect(firstEvent(await runCommand("event.list", {}, maya)).title).toBe(original.title);

    expect(
      await runCommand("event.publish", masked, await as("maya@acme.com", SESSION)),
    ).toMatchObject({
      ok: true,
      result: { title: masked.title },
    });
    const afterWeb = firstEvent(await runCommand("event.list", {}, maya));
    expect(
      await runCommand(
        "event.publish",
        { ...original, revision: afterWeb.revision },
        await as("maya@acme.com", CLI),
      ),
    ).toMatchObject({ ok: true, result: { title: original.title } });
  });

  it("refuses placeholder contact overwrites in term.publish from AI surfaces but allows web and CLI", async () => {
    const { repoDir, as, maya } = await setup();
    const original = {
      id: "vip_support",
      title: "VIP support",
      description: "Escalations go to vip@brand.example or 555-867-5309.",
    };
    expect(await runCommand("term.publish", original, maya)).toMatchObject({ ok: true });
    const now = async () => ({
      revision: revisionOf(await readFile(join(repoDir, termFile(original.id)), "utf8")),
    });
    const masked = { ...original, description: "Escalations go to [email] or [phone]." };

    const aiSurfaces: Surface[] = [
      { name: "chat" },
      { name: "mcp", profile: "analyst", scope: "write" },
      { name: "schedule" },
    ];
    const termMessage: unknown = expect.stringContaining("term.list");
    for (const surface of aiSurfaces) {
      expect(
        await runCommand(
          "term.publish",
          { ...masked, ...(await now()) },
          await as("maya@acme.com", surface),
        ),
      ).toMatchObject({
        ok: false,
        error: { code: "conflict", message: termMessage },
      });
    }
    expect(await readFile(join(repoDir, termFile(original.id)), "utf8")).toContain(
      "vip@brand.example",
    );

    expect(
      await runCommand(
        "term.publish",
        { ...masked, ...(await now()) },
        await as("maya@acme.com", SESSION),
      ),
    ).toMatchObject({
      ok: true,
      result: { description: masked.description },
    });
    expect(
      await runCommand(
        "term.publish",
        { ...original, ...(await now()) },
        await as("maya@acme.com", CLI),
      ),
    ).toMatchObject({
      ok: true,
      result: { description: original.description },
    });
  });
});
