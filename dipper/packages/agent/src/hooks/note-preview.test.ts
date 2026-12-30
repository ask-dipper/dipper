import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { testAgent } from "../test/fixtures.ts";
import { afterAll, expect, it, vi } from "bun:test";
import {
  contextFor,
  fieldsOf,
  fixtureRepo,
  memoryStores,
  runCommand,
  startFakeCube,
} from "@dipper/core";
import { ConversationDetail, type OpenQuestions } from "../browser.ts";
import Type from "typebox";
import { Value } from "typebox/value";
import { hostedBackend } from "../hosted.ts";
import { noteQuestionFor, noteChecks } from "../chat/note-questions.ts";
import { writePreview } from "../write-preview.ts";
import { batchProblem } from "./write-checks.ts";
import { writeQuestion } from "./wordings.ts";

const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

const AUTH = { secret: "s".repeat(32) };

type Stores = NonNullable<NonNullable<Parameters<typeof contextFor>[3]>["stores"]>;
type NoteStore = NonNullable<Stores["notes"]>;
type NoteRecord = Awaited<ReturnType<NoteStore["find"]>>[number];

function notesInMemory(notes: Map<string, NoteRecord>): NoteStore {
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
  };
}

async function setup() {
  const repoDir = await fixtureRepo();
  const notes = new Map<string, NoteRecord>();
  const stores: Stores = {
    ...memoryStores(
      (error) => {
        throw error;
      },
      { testAudit: true },
    ),
    notes: notesInMemory(notes),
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
  // Leaves the notes as a release before titles kept them.
  const forgetTitles = () => {
    for (const [id, note] of notes) {
      const revisions = note.revisions.map(({ body, ...rest }) => {
        const { title: _title, ...words } = body;
        return { ...rest, body: words };
      });
      notes.set(id, { ...note, revisions });
    }
  };
  return { as, author, run, repoDir, forgetTitles };
}

it("shows the exact words of a note before publishing, and nothing of one it can't read", async () => {
  const { as, author, run } = await setup();
  const first = await run("note.create", {
    title: "Why jo@outside.example is asked",
    topics: ["Dashboards"],
    aliases: ["Small cards"],
    text: "Keep it small.\n\n**Ask** jo@outside.example first.",
    effective: { from: "2026-06-01" },
  });
  const preview = await writePreview(author, "note.publish", first);
  const card = writeQuestion("note.publish", first, preview);
  expect(card.question).toBe("Publish this note?");
  expect(preview.summary).toContain("About: the whole company");
  expect(preview.summary).toStartWith(
    "Title: Why [email] is asked\nTopics: Dashboards\nAlso called: Small cards\n",
  );
  expect(preview.summary).toContain("Days: from 2026-06-01");
  expect(preview.summary).toContain("Contact details are hidden here.");
  expect(preview.summary).toContain("Keep it small.\n\n**Ask** ");
  expect(preview.summary).not.toContain("jo@outside.example");

  expect(card.sends).toBeUndefined();
  expect(JSON.stringify(card)).not.toContain("Keep it small.");

  await run("note.publish", first);
  const next = await run("note.revise", {
    ...first,
    title: "A note",
    text: "Keep it smaller.",
    effective: null,
  });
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
    const draft = await run("note.create", { title: "A note", text });
    await run("note.publish", draft);
    return draft;
  };
  const [original, replacement] = [
    await note("Old words."),
    await note("Call jo@outside.example."),
  ];
  const input = { original, replacement };
  const shown = await writePreview(author, "note.supersede", input);
  expect(shown.summary).toContain("Title: A note\n\nOld words.");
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
  const draft = await run("note.create", { title: "A note", text: "Private." });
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
  const draft = await run("note.create", { title: "A note", text: "Call jo@outside.example." });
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
    title: "A note",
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
    title: "A note",
    text: "New account.",
    evidence: [
      { kind: "note", relation: "contradicts", ...target },
      { kind: "app", id: app, relation: "supports" },
    ],
  });
  const preview = await writePreview(author, "note.publish", draft);
  expect(preview.summary).toContain("Evidence (supports): weekly-sales (app)");
  expect(preview.summary).toMatch(
    /Evidence \(contradicts\): A note, \[email\], \d{4}-\d{2}-\d{2} \(note\)/u,
  );
  expect(preview.summary).toContain(`${target.id} revision ${target.revision}`);
  expect(preview.summary).not.toContain("Do not copy this.");
  const other = await as("priya@acme.com");
  const citation = await run(
    "note.create",
    {
      title: "A note",
      text: "See also",
      evidence: [{ kind: "note", ...target, relation: "supports" }],
    },
    other,
  );
  const otherCard = await writePreview(other, "note.publish", citation);
  expect(otherCard.summary).toContain("Evidence (supports): A note, [email], ");
  await rm(join(repoDir, "apps/weekly-sales/subject.id"));
  const unseen = await writePreview(author, "note.publish", draft);
  expect(unseen.summary).toBeUndefined();
  expect(JSON.stringify(unseen)).not.toContain(target.id);
});

it("shows who a note is for and when it is included, against what holds today", async () => {
  const { as, run } = await setup();
  const admin = await as("maya@acme.com");
  const draft = { title: "What we sell", text: "Tents and stoves." };
  const first = await run("note.create", draft, admin);
  const plain = await writePreview(admin, "note.publish", first);
  expect(plain.summary).toContain("Can read it: anyone who can open what it’s about\n");
  expect(plain.summary).toContain("Included: only when Dipper looks it up\n");
  await run("note.publish", first, admin);

  const pinned = await run(
    "note.revise",
    {
      ...first,
      ...draft,
      activation: "always",
      audience: { admins: true, roles: ["developer"] },
      alwaysFor: { admins: true },
    },
    admin,
  );
  const shown = await writePreview(admin, "note.publish", pinned);
  expect(shown.summary).toContain(
    "Can read it: admins or developers, if they can open what it’s about (today: anyone who can open what it’s about)",
  );
  expect(shown.summary).toContain(
    "Included: in every chat and connected AI app of admins, if they can read it (today: only when Dipper looks it up)",
  );
  // The policy is part of what was approved, so the same words under another one ask again.
  expect(shown.noteEvidence).not.toBe(plain.noteEvidence);
  await run("note.publish", pinned, admin);
  const { id, revision } = pinned;
  expect((await writePreview(admin, "note.withdraw", { id, revision })).summary).toContain(
    "Included: in every chat and connected AI app of admins",
  );
});

/** The current revision of the term, as the agent reads it before changing one. */
async function termRevision(as: Parameters<typeof runCommand>[2], id: string): Promise<string> {
  const reply = await runCommand("term.list", {}, as);
  const Terms = Type.Array(Type.Object({ id: Type.String(), revision: Type.String() }));
  const term = Value.Parse(Terms, reply.ok ? reply.result : reply).find((each) => each.id === id);
  return term?.revision ?? "";
}

it.each([
  ["publishes an approved term when nothing changed under the open card", false],
  ["won't publish an approved term once who can read it changed under the open card", true],
])("%s", async (_name, changes) => {
  const { as, repoDir } = await setup();
  const email = "maya@acme.com";
  const readable = { ...cube.cube, metas: new Map() };
  const admin = { ...(await as(email)), cube: readable };
  const words = { id: "popup", title: "Pop-up", description: "A shop open for a few days." };
  const limited = { ...words, audience: { admins: true } };
  expect(await runCommand("term.publish", limited, admin)).toMatchObject({ ok: true });
  const revision = await termRevision(admin, words.id);
  const change = { ...words, revision, description: "Our secret shop." };
  const publish = fauxAssistantMessage(
    fauxToolCall("run_command", { command: "term.publish", input: change }),
    { stopReason: "toolUse" },
  );
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    captureContext: async (viewer) => ({ ...(await as(viewer)), cube: readable }),
    // The first call only gets the command set's rules back.
    responses: [publish, publish, fauxAssistantMessage("It changed.")],
  });
  try {
    const { id } = await agent.create(email, { approval: "manual" });
    await agent.send(email, id, { text: "Change the pop-up term." });
    await agent.idle(email, id);
    const [open] = (await agent.get(email, id))?.questions ?? [];
    expect(open?.questions[0]?.effect).toContain("Can read it: admins, if");
    const opened = { ...words, revision, audience: null };
    const latest = changes
      ? await runCommand("term.publish", opened, admin)
      : await runCommand("term.list", {}, admin);
    expect(latest).toMatchObject({ ok: true });
    await agent.answer(email, id, open?.id ?? "", [{ question: 0, picked: ["Allow"] }]);
    await agent.idle(email, id);
    const saved = JSON.stringify(await runCommand("term.list", {}, admin));
    expect(saved).toContain(changes ? words.description : change.description);
    expect(saved).not.toContain(changes ? change.description : words.description);
  } finally {
    await agent.close();
  }
});

it("shows who a term is for, also when the change leaves that as it is", async () => {
  const { as } = await setup();
  const admin = { ...(await as("maya@acme.com")), cube: { ...cube.cube, metas: new Map() } };
  const words = { id: "popup", title: "Pop-up", description: "A shop open for a few days." };
  const card = async (input: object) =>
    writeQuestion("term.publish", input, await writePreview(admin, "term.publish", input));
  expect((await card(words)).effect).not.toContain("Included:");
  const pinned = { ...words, activation: "always", audience: { admins: true } };
  expect((await card(pinned)).effect).toContain(
    "Included: in every chat and connected AI app, for everyone who can read it",
  );
  expect(await runCommand("term.publish", pinned, admin)).toMatchObject({ ok: true });
  const kept = await card({ ...words, description: "A shop." });
  expect(kept.effect).toContain("Can read it: admins, if");
  // Auto asks about one every chat includes, whatever the call changes.
  expect(await writePreview(admin, "term.publish", words)).toMatchObject({ asks: true });
  expect(await writePreview(admin, "term.remove", { id: words.id })).toMatchObject({ asks: true });
  const opened = await card({ ...words, audience: null });
  expect(opened.effect).toContain(
    "Can read it: anyone who can open what it’s about (today: admins, if",
  );
  const unpinned = await card({ ...words, activation: "on_demand" });
  expect(unpinned.effect).toContain(
    "Included: only when Dipper looks it up (today: in every chat and connected AI app",
  );
  const revision = await termRevision(admin, words.id);
  const narrowed = { ...words, revision, alwaysFor: { roles: ["developer"] } };
  expect((await card(narrowed)).effect).toContain(
    "Included: in every chat and connected AI app of developers",
  );
  expect(await runCommand("term.publish", narrowed, admin)).toMatchObject({ ok: true });
  expect((await card({ ...words, alwaysFor: null })).effect).toContain(
    "for everyone who can read it (today: in every chat and connected AI app of developers",
  );
});

it("asks for a title before publishing a draft from before notes had them", async () => {
  const { author, run, forgetTitles } = await setup();
  const draft = await run("note.create", { title: "A note", text: "Keep it small." });
  forgetTitles();
  const shown = await writePreview(author, "note.publish", draft);
  expect(shown.summary).toBeUndefined();
  expect(shown.refusal).toContain("Revise it with a title");
  const titled = await run("note.revise", {
    ...draft,
    title: "Small cards",
    text: "Keep it small.",
  });
  expect((await writePreview(author, "note.publish", titled)).summary).toStartWith(
    "Title: Small cards\n",
  );
});

it("requires fresh approval for older cards and mismatched evidence", async () => {
  const { as, run } = await setup();
  const read = noteQuestionFor(hostedBackend(as, {}), "sam@acme.com");
  const draft = await run("note.create", { title: "A note", text: "Review this again." });
  const call = { command: "note.publish", input: JSON.stringify(draft) };
  for (const kept of [call, { ...call, noteEvidence: "different" }]) {
    const card = await read(kept);
    expect(card.notePreview).toBeUndefined();
    expect(card.options.map((option) => option.label)).toEqual(["Don't allow"]);
    expect(card.effect).toContain("Ask again for approval");
  }
});

type PendingCard = (preview?: false | string, viewer?: string) => Promise<OpenQuestions>;
const publishing = (input: { id: string; revision: string }) => [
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
];

it("takes back a pending note preview and refuses Allow when the chat is shared", async () => {
  const { repoDir, as, author, run } = await setup();
  const email = "sam@acme.com";
  const visitor = "maya@acme.com";
  const input = await run("note.create", {
    title: "Private plan",
    text: "Only the author can read.",
  });
  const previews: string[] = [];
  const { agent } = await testAgent({
    repoDir,
    apiUrl: "http://localhost:1",
    captureContext: async (viewer) => {
      previews.push(viewer);
      return as(viewer);
    },
    responses: publishing(input),
  });
  try {
    const { id } = await agent.create(email);
    await agent.send(email, id, { text: "Publish my note." });
    await agent.idle(email, id);
    const open = (await agent.get(email, id))?.questions[0];
    if (!open) {
      throw new Error("Expected a pending publication.");
    }
    expect(open.questions[0]?.notePreview).toContain("Only the author");
    await agent.invite(email, id, [visitor], async () => Promise.resolve());
    previews.length = 0;
    for (const viewer of [visitor, email]) {
      for (const mode of [false, open.id, undefined] as const) {
        const card = (await agent.get(viewer, id, mode))?.questions[0]?.questions[0];
        checkClosed(card);
      }
    }
    expect(previews).toEqual([]);
    const allow = [{ question: 0, picked: ["Allow"] }];
    const denied = await agent.answer(email, id, open.id, allow);
    expect(denied).toEqual({
      ok: false,
      message: "Work on your note in a private chat or What Dipper knows.",
    });
    expect(
      (await agent.answer(email, id, open.id, [{ question: 0, picked: ["Don't allow"] }])).ok,
    ).toBe(true);
    await agent.idle(email, id);
    expect(await runCommand("note.get", input, author)).toMatchObject({
      result: { state: "draft" },
    });
  } finally {
    await agent.close();
  }
});

function checkClosed(card: OpenQuestions["questions"][number] | undefined) {
  expect(card?.checkingNote).toBeUndefined();
  expect(card?.retryNote).toBeUndefined();
  expect(card?.notePreview).toBeUndefined();
  expect(card?.options.map((o) => o.label)).toEqual(["Don't allow"]);
}

function checkWaiting(placeholder: OpenQuestions) {
  expect(placeholder.questions[0]?.checkingNote).toBe(true);
  expect(placeholder.questions[0]?.options.map((o) => o.label)).toEqual(["Don't allow"]);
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
      title: "A note",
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
    responses: publishing(input),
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
    const placeholder = await pending(false);
    previews.length = 0;
    checkWaiting(placeholder);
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
  const original = await run("note.create", {
    title: "A note",
    text: "Contact jo@outside.example today.",
  });
  await run("note.publish", original);
  const draft = await run("note.create", {
    title: "A note",
    text: "Tomorrow instead.",
    corrects: original,
  });
  const first = await writePreview(author, "note.publish", draft);
  expect(first.summary).toContain("Corrects:");
  expect(first.summary).toContain(original.revision);
  expect(first.summary).toContain("Contact [email] today.");
  expect(first.summary).not.toContain("jo@outside.example");
  expect(first.summary).not.toContain("newer version");
  const next = await run("note.revise", { ...original, title: "A note", text: "Change" });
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
    title: "A note",
    text: `${"word ".repeat(34)}private.person@outside.example`,
  });
  await run("note.publish", original);
  const first = await run("note.create", { title: "A note", text: "Tomorrow", corrects: original });
  const shown = await writePreview(author, "note.publish", first);
  expect(shown.summary).toContain("[email]");
  expect(shown.summary).not.toContain("private");
  expect(shown.summary).toContain("Corrects: Your note");
  await run("note.publish", first);
  const next = await run("note.revise", { ...first, title: "A note", text: "Later" });
  await run("note.publish", next);
  expect((await writePreview(author, "note.publish", first)).refusal).toContain(
    "This version was replaced",
  );
});

it("joins overlapping checks of the same card but never reuses a finished preview", async () => {
  const { as, run } = await setup();
  const draft = await run("note.create", { title: "A note", text: "One" });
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
  const draft = await run("note.create", { title: "A note", text: "One" });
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
