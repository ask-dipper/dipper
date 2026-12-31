import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setRoutine } from "../access/edit.ts";
import { routineKey } from "../access/person.ts";
import { startFakeCube } from "../cube/fake.ts";
import { expect, it, vi } from "bun:test";
import { Value } from "typebox/value";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { NoteView } from "../notes/schema.ts";
import { subjectResolver } from "./subjects.ts";
import { openDesk } from "./note-access.ts";
import { newSubjectId } from "../repo/subject.ts";
import { failure } from "../test/command-error.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { fail } from "../test/databases.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { resetCube } from "../test/metric-repo.ts";
import { noteCases, noteRepo, SAM, view, workspaceOf } from "../test/note-cases.ts";
import { DELIVERY_CASES } from "../test/note-delivery-cases.ts";
import { TITLE_CASES } from "../test/note-title-cases.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";

const fake = fakeCube(resetCube);

const opened = async () =>
  Promise.resolve({ ...memoryStores(fail, { testAudit: true }), notes: memoryNotes() });
noteCases(fake, opened);
noteCases(fake, opened, TITLE_CASES);
noteCases(fake, opened, DELIVERY_CASES);

it("keeps nothing in memory for a workspace without sign-in, and says what it needs", async () => {
  const stores = memoryStores(fail, { testAudit: true });
  expect(stores.notes).toBeUndefined();
  const repoDir = await noteRepo();
  const config = { webUrl: "http://127.0.0.1:4173" };
  for (const each of [
    workspaceOf(repoDir, fake, { stores, config, signIn: false }),
    workspaceOf(repoDir, fake, {
      stores: { ...stores, notes: memoryNotes() },
      config,
      signIn: false,
    }),
    workspaceOf(repoDir, fake, {}),
  ]) {
    for (const surface of [
      { name: "web", via: "picker" },
      { name: "cli", via: "process", scope: "write" },
    ] as const) {
      const context = await each.as(SAM, { surface });
      for (const [name, input] of [
        ["note.create", { title: "A note", text: "Lost?" }],
        ["note.list", {}],
      ] as const) {
        const reply = await runCommand(name, input, context);
        expect(reply).toMatchObject({ ok: false });
        expect(JSON.stringify(reply)).toMatch(/not_set_up|forbidden/u);
      }
    }
  }
  const context = await workspaceOf(repoDir, fake, { stores, config, signIn: false }).as(SAM);
  const reply = await runCommand("note.list", {}, context);
  expect(reply).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(JSON.stringify(reply)).toContain("sign-in");
});

it("won't open notes using a resolver from a different workspace", async () => {
  const stores = { ...memoryStores(fail, { testAudit: true }), notes: memoryNotes() };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  await runCommand("subject.initialize", {}, await workspace.as("maya@acme.com"));
  const sam = await workspace.as(SAM);
  const resolve = await subjectResolver(sam);
  const lookup = { kind: "workspace" as const, name: "workspace" };
  const previous = await resolve(lookup);
  if (!previous) {
    throw new Error("Missing workspace");
  }

  const path = join(workspace.repoDir, "access.yaml");
  const text = await readFile(path, "utf8");
  const next = newSubjectId();
  await writeFile(path, text.replace(previous.id, next));

  const stale = await failure(openDesk(sam, resolve));
  expect(stale.code).toBe("forbidden");
  expect(await (await openDesk(sam)).resolve(lookup)).toMatchObject({ id: next });
});

it("lets whoever looks after a routine read, change and publish what it wrote, in its name", async () => {
  const stores = { ...memoryStores(fail, { testAudit: true }), notes: memoryNotes() };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  const [maya, sam] = ["maya@acme.com", SAM];
  await runCommand("subject.initialize", {}, await workspace.as(maya));
  const path = join(workspace.repoDir, "access.yaml");
  const id = newSubjectId();
  const entry = { id, name: "Weekly check", role: "viewer" as const, groups: [], scopes: [] };
  await writeFile(path, setRoutine(await readFile(path, "utf8"), entry));

  // The routine's own chat is marked shared so its keepers can work there. It can still
  // draft in its own name, without exposing a keeper's personal drafts.
  const routine = {
    ...(await workspace.as(routineKey(id), { surface: { name: "chat" } })),
    origin: { conversation: "weekly", shared: true as const, routine: id },
  };
  const draft = await view(routine, "note.create", { title: "A note", text: "Returns rose." });
  const missing = { ok: false, error: { code: "not_found" } };
  expect(await runCommand("note.get", { id: draft.id }, await workspace.as(sam))).toMatchObject(
    missing,
  );
  const keeper = await workspace.as(maya);
  const { revision } = await view(keeper, "note.revise", {
    ...{ id: draft.id, revision: draft.revision },
    title: "A note",
    text: "Returns rose in May.",
  });
  await view(keeper, "note.publish", { id: draft.id, revision });
  const read = await view(await workspace.as(sam), "note.get", { id: draft.id });
  expect(read).toMatchObject({ text: "Returns rose in May.", author: "Weekly check" });
});

/** Publishes one note through a store that loses the reply, once it has or hasn't kept the save. */
async function lost(keeps: boolean) {
  const notes = memoryNotes();
  let lose = false;
  const stores = {
    ...memoryStores(fail, { testAudit: true }),
    notes: {
      ...notes,
      save: async (...save: Parameters<typeof notes.save>) => {
        if (!lose) {
          return notes.save(...save);
        }
        if (keeps) {
          await notes.save(...save);
        }
        throw new Error("lost");
      },
    },
  };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  const maya = await workspace.as("maya@acme.com");
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  const sam = await workspace.as(SAM);
  const reply = await runCommand("note.create", { title: "A note", text: "Kept?" }, sam);
  const { id, revision } = Value.Parse(NoteView, reply.ok ? reply.result : reply);
  lose = true;
  await rejectionOf(runCommand("note.publish", { id, revision }, sam));
  const workspaceId = (await (await subjectResolver(sam))({ kind: "workspace", name: "workspace" }))
    ?.id;
  const found = await notes.find(workspaceId ?? "", { ids: [id] });
  const listed = (await stores.audit?.list({})) ?? [];
  const audit = listed.filter(({ command }) => command === "note.publish");
  return { actions: found[0]?.actions ?? [], audit };
}

it("names the audit operation on a publication, so a lost reply can be checked", async () => {
  const kept = await lost(true);
  expect(kept.audit).toMatchObject([{ command: "note.publish", outcome: "unknown" }]);
  expect(kept.actions.map(({ operation }) => operation)).toEqual(
    kept.audit.map(({ operation }) => operation),
  );
  expect((await lost(false)).actions).toEqual([]);
});

it("keeps the first publication at its knownAt boundary when the clock goes back", async () => {
  let now = "2026-06-10T12:00:00.000Z";
  const notes = memoryNotes(() => new Date(now));
  const stores = { ...memoryStores(fail, { testAudit: true }), notes };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  const maya = await workspace.as("maya@acme.com");
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  const sam = await workspace.as(SAM);
  const { id, revision } = await view(sam, "note.create", { title: "A note", text: "One." });
  const first = await view(sam, "note.publish", { id, revision });
  now = "2026-06-10T11:00:00.000Z";
  const next = await view(sam, "note.revise", { id, revision, title: "A note", text: "Two." });
  const second = await view(sam, "note.publish", { id, revision: next.revision });
  expect(await view(sam, "note.get", { id, knownAt: first.publishedAt })).toEqual(first);
  expect(await view(sam, "note.get", { id })).toEqual(second);
  expect(first.publishedAt).toBe("2026-06-10T12:00:00.001Z");
  expect(second.recordedAt).toBe("2026-06-10T12:00:00.002Z");
  expect(second.publishedAt).toBe("2026-06-10T12:00:00.003Z");
});

it("bounds evidence checks for the whole list and keeps the fast links", async () => {
  const notes = memoryNotes();
  const stores = { ...memoryStores(fail, { testAudit: true }), notes };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  await runCommand("subject.initialize", {}, await workspace.as("maya@acme.com"));
  const sam = await workspace.as(SAM);
  const post = async (input: object) => {
    const { id, revision } = await view(sam, "note.create", input);
    return view(sam, "note.publish", { id, revision });
  };
  const target = await post({ title: "A note", text: "Source" });
  const app = await (await subjectResolver(sam))({ kind: "app", name: "sales" });
  const fast = { kind: "app", relation: "supports", id: app?.id };
  const slow = { kind: "note", relation: "contradicts", id: target.id, revision: target.revision };
  const input = { title: "A note", text: "Explanation", evidence: [slow, fast] };
  await post(input);
  await post(input);
  const calls: string[][] = [];
  const reports: unknown[][] = [];
  const list = await runCommand(
    "note.list",
    {},
    {
      ...sam,
      reportNoteAccess: (...args) => reports.push(args),
      notes: {
        ...notes,
        find: async (id, filter) => {
          if (filter.ids) {
            calls.push([...filter.ids]);
            await new Promise((resolve) => setTimeout(resolve, 3000));
          }
          return notes.find(id, filter);
        },
      },
    },
  );
  expect(calls).toEqual([[target.id]]);
  expect(reports).toEqual([[]]);
  expect(list).toMatchObject({
    result: { notes: [target, { evidence: [fast] }, { evidence: [fast] }] },
  });
}, 6000);

it("gives slow Cube evidence 2 seconds to read and 30 to save, preview or publish", async () => {
  const stores = { ...memoryStores(fail, { testAudit: true }), notes: memoryNotes() };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  await runCommand("subject.initialize", {}, await workspace.as("maya@acme.com"));
  const sam = await workspace.as(SAM);
  const metric = await (await subjectResolver(sam))({ kind: "member", name: "orders.cogs" });
  const evidence = [{ kind: "member", relation: "supports", id: metric?.id }];
  const hung = Promise.withResolvers<undefined>();
  let delay = 3000;
  const slow = await startFakeCube({
    beforeMeta: async () => {
      vi.advanceTimersByTime(delay);
      if (delay === 30_000) {
        await hung.promise;
      }
    },
  });
  resetCube(slow);
  const as = { ...sam, cube: slow.cube };
  vi.useFakeTimers();
  try {
    const first = await view(as, "note.create", { title: "A note", text: "Cost", evidence });
    const { id, revision } = await view(as, "note.revise", {
      id: first.id,
      revision: first.revision,
      title: "A note",
      text: "New",
    });
    expect((await view(as, "note.get", { id, revision })).evidence).toBeUndefined();
    let approved = "";
    const preview = {
      ...as,
      previewEvidence: (digest: string) => {
        approved = digest;
      },
    };
    expect(await view(preview, "note.get", { id, revision })).toMatchObject({ evidence });
    expect(approved).not.toBe("");
    delay = 30_000;
    for (const [command, input] of [
      ["note.create", { title: "A note", text: "Cost", evidence }],
      ["note.revise", { id, revision, title: "A note", text: "Another" }],
      ["note.get", { id, revision }],
      ["note.publish", { id, revision }],
    ] as const) {
      expect(await runCommand(command, input, preview)).toMatchObject({
        ok: false,
        error: { code: "upstream" },
      });
    }
    // Start a fresh request instead of joining the one Cube has yet to answer.
    vi.advanceTimersByTime(6000);
    delay = 3000;
    expect(
      await view({ ...as, approvedEvidence: approved }, "note.publish", { id, revision }),
    ).toMatchObject({ evidence });
    delay = 30_000;
    const other = await workspace.as("maya@acme.com");
    let signaled = false;
    const reader = {
      ...other,
      cube: slow.cube,
      previewEvidence: () => {
        signaled = true;
      },
    };
    expect((await view(reader, "note.get", { id, revision })).state).toBe("published");
    expect(signaled).toBe(false);
  } finally {
    hung.resolve(undefined);
    vi.useRealTimers();
    slow.close();
  }
});

it("bounds reverse lookups and correction target checks without turning an outage into permission", async () => {
  const notes = memoryNotes();
  const stores = { ...memoryStores(fail, { testAudit: true }), notes };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  await runCommand("subject.initialize", {}, await workspace.as("maya@acme.com"));
  const sam = await workspace.as(SAM);
  const { id, revision } = await view(sam, "note.create", { title: "A note", text: "First" });
  const corrects = { id, revision };
  const original = await view(sam, "note.publish", corrects);
  const input = { title: "A note", text: "Second", corrects };
  const draft = await view(sam, "note.create", input);
  const key = { id: draft.id, revision: draft.revision };
  const waiting = Promise.withResolvers<never[]>();
  const hung = {
    ...sam,
    notes: {
      ...notes,
      find: async (...args: Parameters<typeof notes.find>) => {
        const [, filter] = args;
        if (filter.correcting || filter.ids?.includes(id) === true) {
          await Promise.resolve();
          vi.advanceTimersByTime(filter.correcting ? 2000 : 30_000);
          return waiting.promise;
        }
        return notes.find(...args);
      },
    },
  };
  vi.useFakeTimers();
  try {
    for (const [command, args] of [
      ["note.create", input],
      ["note.revise", { ...key, title: "A note", text: "Another" }],
      ["note.publish", key],
    ] as const) {
      expect(await runCommand(command, args, hung)).toMatchObject({ error: { code: "upstream" } });
    }
    expect(await runCommand("note.list", { show: "mine" }, sam)).toMatchObject({
      result: { notes: [draft] },
    });
    await view(sam, "note.publish", key);
    const slow = {
      ...sam,
      notes: {
        ...notes,
        find: async (...args: Parameters<typeof notes.find>) =>
          args[1].correcting ? hung.notes.find(...args) : notes.find(...args),
      },
    };
    expect(await view(slow, "note.get", corrects)).toEqual(original);
    expect((await view(sam, "note.get", corrects)).correctedBy).toHaveLength(1);
  } finally {
    waiting.resolve([]);
    vi.useRealTimers();
  }
});

it("starts the link budget after a metric note's own slow access check", async () => {
  const notes = memoryNotes();
  const stores = { ...memoryStores(fail, { testAudit: true }), notes };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  await runCommand("subject.initialize", {}, await workspace.as("maya@acme.com"));
  const sam = await workspace.as(SAM);
  const post = async (input: object) => {
    const { id, revision } = await view(sam, "note.create", input);
    return view(sam, "note.publish", { id, revision });
  };
  const source = await post({ title: "A note", text: "Source" });
  const evidence = [
    { relation: "supports", kind: "note", id: source.id, revision: source.revision },
  ];
  const { id, revision } = await post({
    title: "A note",
    text: "Cost",
    subjects: [{ kind: "member", name: "orders.cogs" }],
    evidence,
  });
  const correction = await post({ title: "A note", text: "Updated", corrects: { id, revision } });
  const slow = await startFakeCube({
    beforeMeta: async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    },
  });
  resetCube(slow);
  const reader = {
    ...sam,
    cube: slow.cube,
    notes: {
      ...notes,
      find: async (...args: Parameters<typeof notes.find>) => {
        const [, filter] = args;
        if (filter.correcting || filter.ids?.includes(source.id) === true) {
          await Promise.resolve();
          vi.advanceTimersByTime(100);
        }
        return notes.find(...args);
      },
    },
  };
  const expected = { id, revision, evidence, correctedBy: [{ id: correction.id }] };
  vi.useFakeTimers();
  try {
    expect(await view(reader, "note.get", { id })).toMatchObject(expected);
    vi.advanceTimersByTime(6000);
    expect(await runCommand("note.history", { id }, reader)).toMatchObject({
      result: { versions: [expected] },
    });
    vi.advanceTimersByTime(6000);
    expect(await runCommand("note.list", {}, reader)).toMatchObject({
      result: { notes: [source, expected, correction] },
    });
    expect(slow.metaReads.length).toBeGreaterThanOrEqual(3);
  } finally {
    vi.useRealTimers();
    slow.close();
  }
});
