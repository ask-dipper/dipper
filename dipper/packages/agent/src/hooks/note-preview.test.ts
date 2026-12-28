import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { testAgent } from "../test/fixtures.ts";
import { expect, it, vi } from "bun:test";
import {
  contextFor,
  fieldsOf,
  fixtureRepo,
  memoryStores,
  runCommand,
  startFakeCube,
} from "@dipper/core";
import { ConversationDetail, type OpenQuestions } from "../browser.ts";
import { Value } from "typebox/value";
import { hostedBackend } from "../hosted.ts";
import { noteQuestionFor, noteChecks } from "../chat/note-questions.ts";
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
    supersede: async () => Promise.reject(new Error("No test here replaces a note.")),
    withdraw: async () => Promise.reject(new Error("No test here withdraws a note.")),
    erase: async () => Promise.reject(new Error("No test here erases a note.")),
    brief: async () => Promise.resolve([]),
    setBrief: async () => Promise.reject(new Error("No test here sets the brief.")),
    removeBrief: async () => Promise.reject(new Error("No test here removes from the brief.")),
  };
}

async function setup() {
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
  const run = async (name: string, input: unknown, caller = author) => {
    const reply = await runCommand(name, input, caller);
    expect(reply).toMatchObject({ ok: true });
    const result = fieldsOf(reply.ok ? reply.result : {});
    const id = result.get("id");
    const revision = result.get("revision");
    if (typeof id !== "string" || typeof revision !== "string") {
      throw new Error("Expected a revision.");
    }
    return { id, revision };
  };
  return { as, author, run, repoDir };
}

it("shows the exact words of a note before publishing, and nothing of one it can't read", async () => {
  const { as, author, run } = await setup();
  const first = await run("note.create", {
    text: "Keep it small.\n\n**Ask** jo@outside.example first.",
    effective: { from: "2026-06-01" },
  });
  const preview = await writePreview(author, "note.publish", first);
  const card = writeQuestion("note.publish", first, preview);
  expect(card.question).toBe("Save this note for everyone?");
  expect(preview.summary).toContain("About: the whole company");
  expect(preview.summary).toContain("Days: from 2026-06-01");
  expect(preview.summary).toContain("Contact details are hidden here.");
  expect(preview.summary).toContain("Keep it small.\n\n**Ask** ");
  expect(preview.summary).not.toContain("jo@outside.example");

  expect(card.sends).toBeUndefined();
  expect(JSON.stringify(card)).not.toContain("Keep it small.");

  await run("note.publish", first);
  const next = await run("note.revise", { ...first, text: "Keep it smaller.", effective: null });
  const second = await writePreview(author, "note.publish", next);
  expect(second.summary).toContain("Replaces the published version.");
  expect(second.summary).not.toContain("Days:");
  expect(second.summary).not.toContain("Contact details");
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
  await run("note.publish", next);
  const replaced = await writePreview(author, "note.publish", first);
  expect(replaced.refusal).toContain("Revise the current version");
  expect(replaced.summary).toBeUndefined();
});

it("shows both notes before one is marked as replaced, and asks nothing when one is hidden", async () => {
  const { as, author, run } = await setup();
  const note = async (text: string) => {
    const draft = await run("note.create", { text });
    await run("note.publish", draft);
    return draft;
  };
  const [original, replacement] = [
    await note("Old words."),
    await note("Call jo@outside.example."),
  ];
  const input = { original, replacement };
  const shown = await writePreview(author, "note.supersede", input);
  expect(shown.summary).toContain("Old words.");
  expect(shown.summary).toContain("Call [email].");
  const card = writeQuestion("note.supersede", input, shown);
  expect(card.question).toBe("Mark this note as replaced?");
  // The words are read again for whoever opens the card, and never kept with the question.
  expect(JSON.stringify(card)).not.toContain("Old words.");
  const { noteEvidence = "" } = shown;
  const call = { command: "note.supersede", input: JSON.stringify(input), noteEvidence };
  const read = noteQuestionFor(hostedBackend(as, {}), "sam@acme.com");
  expect((await read(call)).notePreview).toBe(shown.summary);
  const { noteEvidence: _checked, ...unchecked } = call;
  expect(await read(unchecked)).toMatchObject({
    question: "This note can’t be marked as replaced.",
    options: [{ label: "Don't allow" }],
  });
  const draft = await run("note.create", { text: "Private." });
  const hidden = await writePreview(await as("maya@acme.com"), "note.supersede", {
    original,
    replacement: draft,
  });
  expect(hidden.summary).toBeUndefined();
  const calls = [input, { original: replacement, replacement: original }].map((each) => ({
    command: "note.supersede",
    input: each,
  }));
  expect(batchProblem(author, calls)).toContain("on its own");
});

it("shows the published note before withdrawing it, and asks nothing for a draft", async () => {
  const { as, author, run } = await setup();
  const draft = await run("note.create", { text: "Call jo@outside.example." });
  expect((await writePreview(author, "note.withdraw", draft)).summary).toBeUndefined();
  await run("note.publish", draft);
  const shown = await writePreview(author, "note.withdraw", draft);
  expect(shown.summary).toContain("Call [email].");
  expect(shown.noteEvidence).toBe(draft.revision);
  const card = writeQuestion("note.withdraw", draft, shown);
  expect(card.question).toBe("Withdraw this note?");
  expect(JSON.stringify(card)).not.toContain("Call [email].");
  const read = noteQuestionFor(hostedBackend(as, {}), "sam@acme.com");
  const { noteEvidence = "" } = shown;
  const call = {
    command: "note.withdraw",
    input: JSON.stringify(draft),
    noteEvidence,
  };
  expect((await read(call)).notePreview).toBe(shown.summary);
  expect(
    batchProblem(
      author,
      [draft, draft].map((input) => ({ command: "note.withdraw", input })),
    ),
  ).toContain("on its own");
});

it("previews the cited revision, not a copy of the evidence", async () => {
  const { as, author, run, repoDir } = await setup();
  const target = await run("note.create", {
    text: "Do not copy this.",
    subjects: [{ kind: "app", name: "weekly-sales" }],
  });
  expect((await writePreview(author, "note.publish", target)).summary).toContain(
    "About: Weekly sales",
  );
  await run("note.publish", target);
  const found = await runCommand("subject.resolve", { kind: "app", name: "weekly-sales" }, author);
  const app = fieldsOf(found.ok ? found.result : {}).get("id");
  const draft = await run("note.create", {
    text: "New account.",
    evidence: [
      { kind: "note", relation: "contradicts", ...target },
      { kind: "app", id: app, relation: "supports" },
    ],
  });
  const preview = await writePreview(author, "note.publish", draft);
  expect(preview.summary).toContain("Evidence (supports): weekly-sales (app)");
  expect(preview.summary).toMatch(
    /Evidence \(contradicts\): Your note, \d{4}-\d{2}-\d{2} \(note\)/u,
  );
  expect(preview.summary).toContain(`${target.id} revision ${target.revision}`);
  expect(preview.summary).not.toContain("Do not copy this.");
  const other = await as("priya@acme.com");
  const citation = await run(
    "note.create",
    { text: "See also", evidence: [{ kind: "note", ...target, relation: "supports" }] },
    other,
  );
  const otherCard = await writePreview(other, "note.publish", citation);
  expect(otherCard.summary).toContain("Evidence (supports): [email], ");
  await rm(join(repoDir, "apps/weekly-sales/subject.id"));
  const unseen = await writePreview(author, "note.publish", draft);
  expect(unseen.summary).toBeUndefined();
  expect(JSON.stringify(unseen)).not.toContain(target.id);
});

it("requires fresh approval for older cards and mismatched evidence", async () => {
  const { as, run } = await setup();
  const read = noteQuestionFor(hostedBackend(as, {}), "sam@acme.com");
  const draft = await run("note.create", { text: "Review this again." });
  const call = { command: "note.publish", input: JSON.stringify(draft) };
  for (const kept of [call, { ...call, noteEvidence: "different" }]) {
    const card = await read(kept);
    expect(card.notePreview).toBeUndefined();
    expect(card.options.map((option) => option.label)).toEqual(["Don't allow"]);
    expect(card.effect).toContain("Ask again for approval");
  }
});

type PendingCard = (preview?: false | string, viewer?: string) => Promise<OpenQuestions>;
async function checkSharing(placeholder: OpenQuestions, pending: PendingCard, visitor: string) {
  expect(placeholder.questions[0]?.checkingNote).toBe(true);
  expect(placeholder.questions[0]?.options.map((o) => o.label)).toEqual(["Don't allow"]);
  for (const mode of [false, placeholder.id, undefined] as const) {
    const other = (await pending(mode, visitor)).questions[0];
    expect(other?.checkingNote).toBeUndefined();
    expect(other?.retryNote).toBeUndefined();
    expect(other?.notePreview).toBeUndefined();
    expect(other?.options.map((o) => o.label)).toEqual(["Don't allow"]);
  }
}
async function slowChecks(
  open: OpenQuestions,
  pending: PendingCard,
  delay: (ms: number) => void,
  held: PromiseWithResolvers<undefined>,
) {
  vi.useFakeTimers();
  try {
    delay(3000);
    expect((await pending(open.id)).questions[0]?.notePreview).toContain("Only the author");
    delay(30_000);
    const outage = (await pending(open.id)).questions[0];
    expect(outage?.retryNote).toBe(true);
    expect(outage?.notePreview).toBeUndefined();
    delay(3000);
    const recovered = (await pending(open.id)).questions[0];
    expect(recovered?.notePreview).toContain("Only the author");
    expect(recovered?.options.some((option) => option.label === "Allow")).toBe(true);
  } finally {
    delay(0);
    held.resolve(undefined);
    vi.useRealTimers();
  }
}

it("rechecks a pending publication on reload, reconnect and approval", async () => {
  const { repoDir, as, run } = await setup();
  const email = "sam@acme.com";
  const started = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  let holdNext = false;
  let delay = 0;
  const held = Promise.withResolvers<undefined>();
  const fake = await startFakeCube({
    beforeMeta: async () => {
      if (delay > 0) {
        vi.advanceTimersByTime(delay);
      }
      if (delay === 30_000) {
        await held.promise;
      }
    },
  });
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  const working = { ...(await as(email)), cube: fake.cube };
  const found = await runCommand(
    "subject.resolve",
    { kind: "member", name: "orders.count" },
    working,
  );
  const metric = fieldsOf(found.ok ? found.result : {}).get("id");
  const input = await run(
    "note.create",
    {
      text: "Only the author can read.",
      evidence: [{ kind: "member", id: metric, relation: "contradicts" }],
    },
    working,
  );
  let down = false;
  let visible = true;
  const previews: string[] = [];
  const { agent } = await testAgent({
    repoDir,
    apiUrl: "http://localhost:1",
    captureContext: async (viewer) => {
      previews.push(viewer);
      if (holdNext) {
        holdNext = false;
        started.resolve(undefined);
        await release.promise;
      }
      const context = await as(viewer);
      return visible
        ? { ...context, cube: down ? context.cube : { ...fake.cube, metas: new Map() } }
        : { ...context, signsIn: false };
    },
    responses: [
      fauxAssistantMessage(
        fauxToolCall("run_command", {
          command: "command.describe",
          input: { name: "note.publish" },
        }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(fauxToolCall("run_command", { command: "note.publish", input }), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("Done."),
    ],
  });
  try {
    const { id } = await agent.create(email);
    const call = { command: "note.publish", input: JSON.stringify(input) };
    const missing = await agent.work.run(email, id, call);
    expect(missing.ok).toBe(false);
    expect(missing.result).toContain("didn't check");
    const wrong = await agent.work.run(email, id, { ...call, noteEvidence: "wrong" });
    expect(wrong.ok).toBe(false);
    expect(wrong.result).toContain("evidence or correction changed");
    await agent.send(email, id, { text: "Publish my note." });
    await agent.idle(email, id);
    const pending = async (preview?: false | string, viewer = email) => {
      const reader = await as(viewer, { name: "web", via: "session" });
      const args = { conversation: id, ...(preview !== undefined && { note_preview: preview }) };
      const reply = await runCommand("conversation.get", args, { ...reader, conversations: agent });
      const open = Value.Parse(ConversationDetail, reply.ok ? reply.result : reply).questions[0];
      if (!open) {
        throw new Error("Expected a pending publication");
      }
      return open;
    };
    const open = await pending();
    const visitor = "maya@acme.com";
    await agent.invite(email, id, [visitor], async () => Promise.resolve());
    const placeholder = await pending(false);
    previews.length = 0;
    await checkSharing(placeholder, pending, visitor);
    expect(previews).toEqual([]);
    expect(await pending("another-set")).toEqual(placeholder);
    expect(previews).toEqual([]);
    await slowChecks(
      open,
      pending,
      (ms) => {
        delay = ms;
      },
      held,
    );
    expect(open.questions[0]?.notePreview).toContain("Only the author");
    expect(open.questions[0]?.summary).toBeUndefined();
    expect(open.questions[0]?.notePreview).toContain("Evidence (contradicts): orders.count");
    down = true;
    const failed = await agent.answer(email, id, open.id, [{ question: 0, picked: ["Allow"] }]);
    expect(failed).toMatchObject({
      ok: false,
      message: "Dipper can't check this note's evidence right now. Try again.",
    });
    const retry = (await pending()).questions[0];
    expect(retry?.notePreview).toBeUndefined();
    expect(retry?.retryNote).toBe(true);
    down = false;
    visible = false;
    const unavailable = await pending();
    expect(JSON.stringify(unavailable)).not.toContain("Only the author");
    expect(unavailable.questions[0]?.options.map((option) => option.label)).toEqual([
      "Don't allow",
    ]);
    const events: unknown[] = [];
    const stop = await agent.watch(email, id, (event) => {
      if (event.type === "questions") {
        events.push(event.questions);
      }
    });
    await stop();
    expect(events).toEqual([placeholder.questions]);
    const denied = await agent.answer(email, id, open.id, [{ question: 0, picked: ["Allow"] }]);
    expect(denied.ok).toBe(false);
    visible = true;
    expect((await pending()).questions[0]?.notePreview).toContain(
      "Evidence (contradicts): orders.count",
    );
    holdNext = true;
    const late = agent.get(email, id, open.id);
    await started.promise;
    expect((await agent.answer(email, id, open.id, [{ question: 0, picked: ["Allow"] }])).ok).toBe(
      true,
    );
    await agent.idle(email, id);
    release.resolve(undefined);
    expect((await late)?.questions).toEqual([]);
    expect(await runCommand("note.get", input, working)).toMatchObject({
      result: { state: "published" },
    });
  } finally {
    release.resolve(undefined);
    fake.close();
    await agent.close();
  }
});

it("binds approval to a masked excerpt and warns when a correction addresses an older version", async () => {
  const { as, author, run } = await setup();
  const original = await run("note.create", { text: "Contact jo@outside.example today." });
  await run("note.publish", original);
  const draft = await run("note.create", { text: "Tomorrow instead.", corrects: original });
  const first = await writePreview(author, "note.publish", draft);
  expect(first.summary).toContain("Corrects:");
  expect(first.summary).toContain(original.revision);
  expect(first.summary).toContain("Contact [email] today.");
  expect(first.summary).not.toContain("jo@outside.example");
  expect(first.summary).not.toContain("newer version");
  const next = await run("note.revise", { ...original, text: "Change" });
  await run("note.publish", next);
  const second = await writePreview(author, "note.publish", draft);
  expect(second.summary).toContain("A newer version");
  expect(second.noteEvidence).not.toBe(first.noteEvidence);
  const read = noteQuestionFor(hostedBackend(as, {}), "sam@acme.com");
  const stale = await read({
    command: "note.publish",
    input: JSON.stringify(draft),
    noteEvidence: first.noteEvidence ?? "",
  });
  expect(stale.notePreview).toBeUndefined();
  expect(stale.options.map((o) => o.label)).toEqual(["Don't allow"]);
});

it("masks a contact that crosses the excerpt boundary and explains a replaced correction", async () => {
  const { author, run } = await setup();
  const original = await run("note.create", {
    text: `${"word ".repeat(34)}private.person@outside.example`,
  });
  await run("note.publish", original);
  const first = await run("note.create", { text: "Tomorrow", corrects: original });
  const shown = await writePreview(author, "note.publish", first);
  expect(shown.summary).toContain("[email]");
  expect(shown.summary).not.toContain("private");
  expect(shown.summary).toContain("Corrects: Your note");
  await run("note.publish", first);
  const next = await run("note.revise", { ...first, text: "Later" });
  await run("note.publish", next);
  expect((await writePreview(author, "note.publish", first)).refusal).toContain(
    "This version was replaced",
  );
});

it("joins overlapping checks of the same card but never reuses a finished preview", async () => {
  const { as, run } = await setup();
  const draft = await run("note.create", { text: "One" });
  let reads = 0;
  const backend = hostedBackend(async (email) => {
    reads += 1;
    return as(email);
  }, {});
  const checks = noteChecks(backend);
  const check = checks("sam@acme.com", "chat", "set");
  const call = { command: "note.publish", input: JSON.stringify(draft) };
  const visitor = checks("maya@acme.com", "chat", "set");
  await Promise.all([check(call), check(call), visitor(call)]);
  expect(reads).toBe(2);
  await check(call);
  expect(reads).toBe(3);
});

it("expires a stuck shared check and lets the same viewer retry", async () => {
  const { as, run } = await setup();
  const draft = await run("note.create", { text: "One" });
  const held = Promise.withResolvers<undefined>();
  let reads = 0;
  const backend = hostedBackend(async (email) => {
    if (++reads === 1) {
      await held.promise;
    }
    return as(email);
  }, {});
  const check = noteChecks(backend)("sam@acme.com", "chat", "set");
  const call = { command: "note.publish", input: JSON.stringify(draft) };
  vi.useFakeTimers();
  try {
    const first = check(call);
    vi.advanceTimersByTime(30000);
    expect(await first).toMatchObject({ retryNote: true });
    await check(call);
    expect(reads).toBe(2);
  } finally {
    held.resolve(undefined);
    vi.useRealTimers();
  }
});
