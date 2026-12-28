import { describe, expect, it } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkedAccess } from "../access/access.ts";
import { newSubjectId } from "../repo/subject.ts";
import Type from "typebox";
import { Value } from "typebox/value";
import { contextFor } from "../context.ts";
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

describe("private, correctable, forgettable personal preferences (#1154)", () => {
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
      parseLearn(await runCommand("memory.learn", { category: "store", value: "US store" }, maya)),
    ).toMatchObject({ saved: true, receipt: { action: "added", category: "store" } });

    // 2. Routine suggestions ON, memory OFF -> no learning.
    await runCommand("discovery.consent.set", { memory: false, routineSuggestions: true }, maya);
    expect(
      parseLearn(await runCommand("memory.learn", { category: "region", value: "US store" }, maya)),
    ).toEqual({ saved: false, reason: "disabled" });

    // 3. Memory ON, routine suggestions OFF -> background learning works with receipt.
    expect(
      await runCommand("discovery.consent.set", { memory: true, routineSuggestions: false }, maya),
    ).toMatchObject({
      ok: true,
      result: { memoryEnabled: true, routineSuggestionsEnabled: false },
    });
    const added = parseLearn(
      await runCommand("memory.learn", { category: "region", value: "US store" }, maya),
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
      await runCommand("memory.learn", { category: "region", value: "US and Canada" }, maya),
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
      parseLearn(await runCommand("memory.learn", { category: "region", value: "EU store" }, maya)),
    ).toEqual({ saved: false, reason: "disabled" });
  });

  it("shows what is saved now from an old receipt, so Undo there takes back what it shows", async () => {
    const { as } = await setup();
    const maya = await as("maya@acme.com");
    await runCommand("memory.learn", { category: "store", value: "US store" }, maya);
    await runCommand("memory.learn", { category: "store", value: "EU store" }, maya);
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

  it("isolates preferences per person and supports Edit and Undo (restore previous or remove new)", async () => {
    const { as } = await setup();
    const maya = await as("maya@acme.com");
    const sam = await as("sam@acme.com");

    await runCommand("discovery.consent.set", { memory: true }, maya);
    await runCommand("discovery.consent.set", { memory: true }, sam);
    await runCommand("memory.learn", { category: "store", value: "US store" }, maya);

    // Sam never sees Maya's preferences.
    expect(await runCommand("memory.list", {}, sam)).toMatchObject({
      ok: true,
      result: { enabled: true, preferences: [], blockedCategories: [] },
    });

    // Edit updates Maya's preference; Undo restores the previous value.
    expect(
      await runCommand("memory.edit", { category: "store", value: "UK store" }, maya),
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

  it("forgets across revisions, receipts and work copies, blocks silent re-learning, and allows explicit re-learning", async () => {
    const { as, stores } = await setup();
    const maya = await as("maya@acme.com");
    await runCommand("discovery.consent.set", { memory: true }, maya);

    const secretPref = "Private VIP segment alpha-99";
    const first = parseLearn(
      await runCommand("memory.learn", { category: "segment", value: secretPref }, maya),
    );
    expect(first.receipt?.revision).toBe(1);

    // Simulate a derived copy in chat work storage, and a teammate's work with the same words.
    const copy = (id: string, person: string): Run => ({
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
    await stores.work.add(copy("chat-pref-copy", "maya@acme.com"), []);
    await stores.work.add(copy("sams-work", "sam@acme.com"), []);

    // Receipt is readable before forget.
    expect(await runCommand("memory.receipt", { category: "segment" }, maya)).toMatchObject({
      ok: true,
      result: { receipt: { category: "segment", value: secretPref, revision: 1 } },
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
    expect(await stores.work.read("sams-work")).toEqual(copy("sams-work", "sam@acme.com"));
    const afterForget = await runCommand("memory.list", {}, maya);
    expect(afterForget.ok).toBe(true);
    expect(JSON.stringify(afterForget)).not.toContain(secretPref);
    expect(afterForget).toMatchObject({
      ok: true,
      result: { preferences: [], blockedCategories: [{ category: "segment" }] },
    });

    // A new background mention does not silently recreate the forgotten preference.
    expect(
      parseLearn(
        await runCommand("memory.learn", { category: "segment", value: "New mention" }, maya),
      ),
    ).toEqual({ saved: false, reason: "blocked" });

    // Only an explicit request (or removing the block) permits learning it again.
    expect(
      parseLearn(
        await runCommand(
          "memory.learn",
          { category: "segment", value: "Enterprise", explicit: true },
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
