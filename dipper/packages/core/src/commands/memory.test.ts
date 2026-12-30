import { describe, expect, it } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkedAccess } from "../access/access.ts";
import { newSubjectId } from "../repo/subject.ts";
import Type from "typebox";
import { Value } from "typebox/value";
import { contextFor } from "../context.ts";
import { canonical } from "../json.ts";
import type { Run } from "../kernel/schema.ts";
import { PreferenceReceipt } from "../memory/store.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const AUTH = { secret: "s".repeat(32) };
const CLI = { name: "cli" as const, via: "process" as const, scope: "write" as const };
const SESSION = { name: "web" as const, via: "session" as const };
const fake = fakeCube();

const LearnReply = Type.Object({
  saved: Type.Boolean(),
  reason: Type.Optional(Type.Enum(["disabled", "blocked"])),
  receipt: Type.Optional(PreferenceReceipt),
});

async function setup() {
  const repoDir = await fixtureRepo();
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  const as = async (email: string, surface: typeof CLI | typeof SESSION = SESSION) =>
    contextFor({ repoDir, cube: fake.cube, auth: AUTH }, email, surface, { stores });
  const maya = await as("maya@acme.com", CLI);
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  return { repoDir, stores, as };
}

function parseLearn(reply: Awaited<ReturnType<typeof runCommand>>) {
  expect(reply.ok).toBe(true);
  if (!reply.ok || !Value.Check(LearnReply, reply.result)) {
    throw new Error("Expected LearnReply");
  }
  return reply.result;
}

// Simulate a derived copy in chat work storage, and a teammate's work with the same words.
const copy = (id: string, person: string, secretPref: string): Run => ({
  id,
  task: "command:chat.call",
  input: { text: secretPref },
  title: null,
  work: null,
  person,
  askedBy: person,
  via: "person",
  origin: null,
  parent: null,
  step: null,
  state: "done",
  due: null,
  question: null,
  yes: null,
  agreed: null,
  change: false,
  passed: false,
  began: false,
  stuck: false,
  poked: false,
  memo: null,
  result: { saved: secretPref },
  error: null,
  tries: 1,
  holder: null,
  lease: null,
  created: "2026-03-01T12:00:00.000Z",
  updated: "2026-03-01T12:00:01.000Z",
  ended: "2026-03-01T12:00:01.000Z",
});

describe("private, correctable, forgettable personal preferences (#1154)", () => {
  it("requires an explicit title both to learn and to change a preference", async () => {
    const { as } = await setup();
    const maya = await as("maya@acme.com");
    for (const name of ["memory.learn", "memory.edit"]) {
      expect(await runCommand(name, { category: "store", value: "US store" }, maya)).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
    expect(await runCommand("memory.list", {}, maya)).toMatchObject({
      result: { preferences: [] },
    });
  });

  it("reads the current workspace each time and refuses a replaced account", async () => {
    const { repoDir, as } = await setup();
    const maya = await as("maya@acme.com");
    const path = join(repoDir, "access.yaml");
    const text = await readFile(path, "utf8");
    const { workspaceId } = checkedAccess(text).file;
    if (workspaceId === undefined || typeof maya.principalId !== "string") {
      throw new Error("Missing subject IDs.");
    }
    const list = async () => runCommand("memory.list", {}, maya);
    await runCommand("discovery.consent.set", { memory: false }, maya);
    expect(await list()).toMatchObject({ ok: true, result: { enabled: false } });
    await writeFile(path, text.replace(workspaceId, newSubjectId()));
    expect(await list()).toMatchObject({ ok: true, result: { enabled: true } });
    await writeFile(path, text.replace(maya.principalId, newSubjectId()));
    expect(await list()).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("learns until the person turns it off, independent of routine suggestions", async () => {
    const { as } = await setup();
    const maya = await as("maya@acme.com");

    // 1. Nobody has to turn memory on.
    expect(
      parseLearn(
        await runCommand(
          "memory.learn",
          { category: "store", title: "My store", value: "US store" },
          maya,
        ),
      ),
    ).toMatchObject({ saved: true, receipt: { action: "added", category: "store" } });

    // 2. Routine suggestions ON, memory OFF -> no learning.
    await runCommand("discovery.consent.set", { memory: false, routineSuggestions: true }, maya);
    expect(
      parseLearn(
        await runCommand(
          "memory.learn",
          { category: "region", title: "My region", value: "US store" },
          maya,
        ),
      ),
    ).toEqual({ saved: false, reason: "disabled" });

    // 3. Memory ON, routine suggestions OFF -> background learning works with receipt.
    expect(
      await runCommand("discovery.consent.set", { memory: true, routineSuggestions: false }, maya),
    ).toMatchObject({
      ok: true,
      result: { memoryEnabled: true, routineSuggestionsEnabled: false },
    });
    const added = parseLearn(
      await runCommand(
        "memory.learn",
        { category: "region", title: "My region", value: "US store" },
        maya,
      ),
    );
    expect(added).toMatchObject({
      saved: true,
      receipt: {
        action: "added",
        category: "region",
        value: "US store",
        previousValue: null,
        revision: 1,
      },
    });

    // 4. Both ON -> updating returns an updated receipt with previousValue.
    await runCommand("discovery.consent.set", { routineSuggestions: true }, maya);
    const updated = parseLearn(
      await runCommand(
        "memory.learn",
        { category: "region", title: "My region", value: "US and Canada" },
        maya,
      ),
    );
    expect(updated).toMatchObject({
      saved: true,
      receipt: {
        action: "updated",
        category: "region",
        value: "US and Canada",
        previousValue: "US store",
        revision: 2,
      },
    });

    // Switching memory off stops further learning without affecting routine suggestions.
    expect(await runCommand("discovery.consent.set", { memory: false }, maya)).toMatchObject({
      ok: true,
      result: { memoryEnabled: false, routineSuggestionsEnabled: true },
    });
    expect(
      parseLearn(
        await runCommand(
          "memory.learn",
          { category: "region", title: "My region", value: "EU store" },
          maya,
        ),
      ),
    ).toEqual({ saved: false, reason: "disabled" });
  });

  it("shows what is saved now from an old receipt, so Undo there takes back what it shows", async () => {
    const { as } = await setup();
    const maya = await as("maya@acme.com");
    await runCommand(
      "memory.learn",
      { category: "store", title: "My store", value: "US store" },
      maya,
    );
    await runCommand(
      "memory.learn",
      { category: "store", title: "My store", value: "EU store" },
      maya,
    );
    const receipt = async () => runCommand("memory.receipt", { category: "store" }, maya);
    expect(await receipt()).toMatchObject({
      ok: true,
      result: { receipt: { value: "EU store", previousValue: "US store", revision: 2 } },
    });
    await runCommand("memory.undo", { category: "store" }, maya);
    expect(await receipt()).toMatchObject({
      ok: true,
      result: { receipt: { value: "US store", previousValue: null, revision: 1 } },
    });
  });

  it("requires a title on each value and undoes a change to both", async () => {
    const { as } = await setup();
    const maya = await as("maya@acme.com");
    const labels = { title: "Which store", topics: ["Stores"], aliases: ["Shop"] };
    const list = async () => runCommand("memory.list", {}, maya);
    const learned = await runCommand(
      "memory.learn",
      { category: "store", value: " US store ", ...labels },
      maya,
    );
    expect(parseLearn(learned).receipt).toMatchObject({ title: "Which store", value: "US store" });
    await runCommand(
      "memory.edit",
      { category: "store", title: "My store", value: "EU store" },
      maya,
    );
    expect(await list()).toMatchObject({
      result: { preferences: [{ title: "My store", value: "EU store" }] },
    });
    await runCommand("memory.undo", { category: "store" }, maya);
    expect(await list()).toMatchObject({
      result: { preferences: [{ ...labels, value: "US store", revision: 1 }] },
    });
    for (const bad of [{ value: "  " }, { value: "EU", title: "Two\nlines" }]) {
      const refused = await runCommand(
        "memory.edit",
        { category: "store", title: "My store", ...bad },
        maya,
      );
      expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
    await runCommand("memory.forget", { category: "store" }, maya);
    const after = JSON.stringify(await list());
    expect(after).not.toContain("Which store");
    expect(after).not.toContain("Stores");
  });

  it("isolates preferences per person and supports Edit and Undo (restore previous or remove new)", async () => {
    const { as } = await setup();
    const maya = await as("maya@acme.com");
    const sam = await as("sam@acme.com");

    await runCommand("discovery.consent.set", { memory: true }, maya);
    await runCommand("discovery.consent.set", { memory: true }, sam);
    await runCommand(
      "memory.learn",
      { category: "store", title: "My store", value: "US store" },
      maya,
    );

    // Sam never sees Maya's preferences.
    expect(await runCommand("memory.list", {}, sam)).toMatchObject({
      ok: true,
      result: { enabled: true, preferences: [], blockedCategories: [] },
    });

    // Edit updates Maya's preference; Undo restores the previous value.
    expect(
      await runCommand(
        "memory.edit",
        { category: "store", title: "My store", value: "UK store" },
        maya,
      ),
    ).toMatchObject({
      ok: true,
      result: { receipt: { action: "updated", previousValue: "US store", value: "UK store" } },
    });
    expect(await runCommand("memory.undo", { category: "store" }, maya)).toMatchObject({
      ok: true,
      result: { undone: true, action: "restored", value: "US store" },
    });

    // Undoing the original add removes the preference completely.
    expect(await runCommand("memory.undo", { category: "store" }, maya)).toMatchObject({
      ok: true,
      result: { undone: true, action: "removed", value: null },
    });
    expect(await runCommand("memory.list", {}, maya)).toMatchObject({
      ok: true,
      result: { preferences: [] },
    });
  });

  it("clears a finished work copy even when the change was undone before forgetting", async () => {
    const { as, stores } = await setup();
    const maya = await as("maya@acme.com");
    const wanted = { category: "segment", title: "Current segment", value: "All customers" };
    const old = { ...wanted, title: "Hidden segment", value: "Invite-only accounts" };
    parseLearn(await runCommand("memory.learn", wanted, maya));
    parseLearn(await runCommand("memory.learn", old, maya));
    const run = copy("earlier", "maya@acme.com", old.value);
    await stores.work.add(
      { ...run, input: { call: { command: "memory.learn", input: canonical(old) } } },
      [],
    );
    await stores.work.add(copy("derived", "maya@acme.com", old.value), []);
    const undo = await runCommand("memory.undo", { category: old.category }, maya);
    expect(undo).toEqual({
      ok: true,
      result: { undone: true, action: "restored", value: wanted.value },
    });
    expect(await runCommand("memory.forget", { category: old.category }, maya)).toMatchObject({
      ok: true,
    });
    for (const id of ["earlier", "derived"]) {
      expect(await stores.work.read(id)).toMatchObject({ input: null, result: null });
    }
  });

  it.each(["memory.undo", "memory.forget"])(
    "%s keeps unrelated chat work that contains part of a short preference",
    async (command) => {
      const { as, stores } = await setup();
      const maya = await as("maya@acme.com");
      const input = { category: "size", title: "My size", value: "S" };
      parseLearn(await runCommand("memory.learn", input, maya));
      const other = copy("sales", "maya@acme.com", "Show sales");
      await stores.work.add(other, []);
      await stores.work.add(copy("size", "maya@acme.com", input.value), []);
      expect(await runCommand(command, { category: input.category }, maya)).toMatchObject({
        ok: true,
      });
      expect(await stores.work.read("size")).toMatchObject({ input: null, result: null });
      expect(await stores.work.read("sales")).toEqual(other);
    },
  );

  it("won't save a preference on a routine's say-so or read one through a shared chat script", async () => {
    const maya = await (await setup()).as("maya@acme.com");
    const surface = { name: "chat" } as const;
    const origin = { conversation: "private", routine: "weekly" };
    const input = { category: "display", title: "Layout", value: "Tables first" };
    const denied = { ok: false, error: { code: "forbidden" } };
    expect(await runCommand("memory.learn", input, { ...maya, surface, origin })).toMatchObject(
      denied,
    );
    const shared = { conversation: "team", shared: true as const };
    const script = { name: "sandbox", within: surface } as const;
    expect(
      await runCommand("memory.list", {}, { ...maya, surface: script, origin: shared }),
    ).toMatchObject(denied);
    expect(await runCommand("memory.list", {}, maya)).toMatchObject({
      result: { preferences: [] },
    });
  });

  it("forgets across revisions, receipts and work copies, blocks silent re-learning, and allows explicit re-learning", async () => {
    const { as, stores } = await setup();
    const maya = await as("maya@acme.com");
    await runCommand("discovery.consent.set", { memory: true }, maya);

    const secretPref = "Private VIP segment alpha-99";
    const first = parseLearn(
      await runCommand(
        "memory.learn",
        { category: "segment", title: "My segment", value: secretPref },
        maya,
      ),
    );
    expect(first.receipt?.revision).toBe(1);

    await stores.work.add(copy("chat-pref-copy", "maya@acme.com", secretPref), []);
    const sams = copy("sams-work", "sam@acme.com", secretPref);
    await stores.work.add(sams, []);
    // Allowed calls that named it, the first since replaced, and other work that shares a topic.
    const labels = { title: "Private name", topics: ["Shared topic"], aliases: ["Private alias"] };
    const named = [
      { category: "segment", value: ` ${secretPref}\n"quoted" `, ...labels },
      { category: "segment", value: secretPref, ...labels, title: "Second private name" },
    ];
    for (const [index, input] of named.entries()) {
      const { receipt } = parseLearn(await runCommand("memory.learn", input, maya));
      const call = { command: "memory.learn", input: canonical(input) };
      const result = { ok: true, result: JSON.stringify({ saved: true, receipt }) };
      const run = copy(`named-${String(index)}`, "maya@acme.com", secretPref);
      await stores.work.add({ ...run, input: { call }, result }, []);
    }
    const unrelated = {
      ...copy("unrelated", "maya@acme.com", secretPref),
      ...{ input: { text: "Shared topic" }, result: null },
    };
    await stores.work.add(unrelated, []);

    // Receipt is readable before forget.
    expect(await runCommand("memory.receipt", { category: "segment" }, maya)).toMatchObject({
      ok: true,
      result: { receipt: { category: "segment", value: secretPref, revision: 3 } },
    });

    // Forget erases current value, revisions, receipts, and derived work copies, keeping only a
    // visible removable do-not-learn setting for the category without the forgotten value.
    expect(await runCommand("memory.forget", { category: "segment" }, maya)).toMatchObject({
      ok: true,
      result: { forgotten: true, category: "segment" },
    });
    expect(await runCommand("memory.receipt", { category: "segment" }, maya)).toMatchObject({
      ok: true,
      result: { receipt: null },
    });
    const workCopy = await stores.work.read("chat-pref-copy");
    expect(JSON.stringify(workCopy)).not.toContain(secretPref);
    expect(await stores.work.read("sams-work")).toEqual(sams);
    for (const id of ["named-0", "named-1"]) {
      expect(await stores.work.read(id)).toMatchObject({ input: null, result: null });
    }
    expect(await stores.work.read("unrelated")).toEqual(unrelated);
    const afterForget = await runCommand("memory.list", {}, maya);
    expect(afterForget.ok).toBe(true);
    expect(JSON.stringify(afterForget)).not.toContain(secretPref);
    expect(JSON.stringify(afterForget)).not.toMatch(/private name|private alias|shared topic/iu);
    expect(afterForget).toMatchObject({
      ok: true,
      result: { preferences: [], blockedCategories: [{ category: "segment" }] },
    });

    // A new background mention does not silently recreate the forgotten preference.
    expect(
      parseLearn(
        await runCommand(
          "memory.learn",
          { category: "segment", title: "My segment", value: "New mention" },
          maya,
        ),
      ),
    ).toEqual({ saved: false, reason: "blocked" });

    // Only an explicit request (or removing the block) permits learning it again.
    expect(
      parseLearn(
        await runCommand(
          "memory.learn",
          { category: "segment", title: "My segment", value: "Enterprise", explicit: true },
          maya,
        ),
      ),
    ).toMatchObject({
      saved: true,
      receipt: { action: "added", category: "segment", value: "Enterprise" },
    });
    expect(await runCommand("memory.list", {}, maya)).toMatchObject({
      ok: true,
      result: {
        preferences: [{ category: "segment", value: "Enterprise" }],
        blockedCategories: [],
      },
    });
  });
});
