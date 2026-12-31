// What Dipper keeps of a write it let run unasked, and that records and conversations saved before
// approval modes still read (concept/commands.md).
import { openWorkspace } from "../test/fixtures.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import {
  createRegistry,
  Harness,
  MemoryStorage,
  type EntryRecord,
} from "@earendil-works/pi-durable";
import { expect, it, onTestFinished, vi } from "bun:test";
import { Value } from "typebox/value";
import { approvalConversations } from "../conversations/approval-mode.ts";
import { createConversation, ownConversation, type Store } from "../conversations/conversations.ts";
import { InfoDoc, Unasked } from "../conversations/docs.ts";
import { objectOf } from "../conversations/message-entry.ts";
import { questionSnapshot, recordUnasked } from "../conversations/questions-state.ts";
import type { ApprovalMode } from "../browser.ts";
import { instructionIdFor } from "../conversations/turn-instruction.ts";
import { saidIn } from "./judged-context.ts";
import { runsUnasked } from "./auto-allow.ts";
import type { Judge } from "./judge.ts";

const context = BACKGROUND_CONTEXT;
const MAYA = "maya@acme.com";
const YES = { wanted: 0.98, target: 0.97, standing: 0.96 };
const RENAME = {
  callId: "call-1",
  command: { name: "app.set", effects: "write" },
  input: { app: "weekly-sales", title: "Weekly revenue" },
  question: "Rename Weekly sales?",
} as const;

/** A conversation saved in this mode, or as one from before modes was: with none. */
async function saved(approval?: ApprovalMode) {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  );
  onTestFinished(async () => harness.close(context));
  const store: Store = {
    harness,
    ids: new Map(),
    model: { provider: "faux", modelId: "faux-1" },
    thinking: "high",
    now: () => new Date("2026-11-18T14:00:00.000Z"),
    workspace: openWorkspace,
  };
  const { id } = await createConversation(store, MAYA, approval === undefined ? {} : { approval });
  const conversation = await ownConversation(store, MAYA, id);
  await conversation.commit(async (tx) => {
    await tx.appendEntry(conversation.id, {
      kind: "dipper.message",
      data: { text: "Rename weekly sales to Weekly revenue." },
    });
  }, context);
  const judge = vi.fn<Judge>(async () => Promise.resolve({ allow: true, probabilities: YES }));
  const runs = async (hasJudge: boolean, asks?: true) =>
    runsUnasked(
      { harness: () => harness, ...(hasJudge ? { judge } : {}) },
      asks ? { ...RENAME, shown: { summary: undefined, asks } } : RENAME,
      { conversationId: conversation.id },
      context,
    );
  const kept = async () =>
    (await questionSnapshot(harness, conversation.id, context))?.recentUnasked ?? [];
  const append = async (entry: Pick<EntryRecord, "kind" | "data" | "model">) =>
    conversation.commit(async (tx) => tx.appendEntry(conversation.id, entry), context);
  return { store, harness, conversation, judge, runs, kept, append };
}

const typed = (text: string) => ({ kind: "dipper.message", data: { text } });
const shown = (text: string) => ({ kind: "reply", model: [fauxAssistantMessage(text)] });

it("pairs the last eight typed messages in one backward walk, ignoring later agent words", async () => {
  const { conversation, append } = await saved("auto");
  await append(shown("Which sales?"));
  for (let i = 1; i <= 8; i++) {
    if (i === 5) {
      await append(shown("And which region?"));
    }
    await append(typed(`  message ${String(i)} `));
  }
  await append(shown("These later words cannot grant permission."));
  const entries = vi.fn(conversation.entries.bind(conversation));
  const said = await saidIn({ entries });
  expect(said).toEqual({
    person: "message 8",
    agentBefore: "And which region?",
    earlier: Array.from({ length: 7 }, (_, i) => ({
      person: `message ${String(i + 1)}`,
      agentBefore: i < 4 ? "Which sales?" : "And which region?",
    })),
  });
  expect(entries).toHaveBeenCalledTimes(1);
});

it("keeps whole messages up to the character limits and does not skip over a long one", async () => {
  const { conversation, append } = await saved("auto");
  const full = "x".repeat(4000);
  await append(typed(`${full}!`));
  await append(typed("a"));
  expect((await saidIn(conversation))?.earlier).toEqual([]);
  await append(shown(full));
  await append(typed(full));
  await append(typed(full));
  expect((await saidIn(conversation))?.earlier).toEqual([{ person: full, agentBefore: full }]);
  await append(typed("b"));
  expect((await saidIn(conversation))?.earlier).toEqual([{ person: full, agentBefore: full }]);
});

it("carries a pending message across pages to the preceding reply", async () => {
  const { conversation, append } = await saved("auto");
  await append(shown("Keep this?"));
  await conversation.commit(async (tx) => {
    for (let i = 0; i < 105; i++) {
      await tx.appendEntry(conversation.id, { kind: "note" });
    }
  }, context);
  await append(typed("Yes"));
  const entries = vi.fn(conversation.entries.bind(conversation));
  expect(await saidIn({ entries })).toMatchObject({ person: "Yes", agentBefore: "Keep this?" });
  expect(entries).toHaveBeenCalledTimes(2);
});

it("stops at card answers and empty messages, even when looking for the preceding agent words", async () => {
  const { conversation, append } = await saved("auto");
  for (const data of [{ text: "Don't allow", answered: 0 }, { text: " " }]) {
    await append(shown("Older request"));
    await append({ kind: "dipper.message", data });
    expect(await saidIn(conversation)).toBeUndefined();
    await append(typed("New request"));
    expect(await saidIn(conversation)).toEqual({
      person: "New request",
      agentBefore: "",
      earlier: [],
    });
  }
});

const permission = (picked: string, kind = "write") => ({
  kind,
  questions: [
    {
      header: "Permission",
      question: "Publish Weekly sales?",
      options: [
        { label: "Allow", description: "" },
        { label: "Don't allow", description: "" },
      ],
    },
  ],
  answers: [{ question: 0, picked: [picked] }],
});
const choice = (answers: object[], more: object[] = []) => ({
  kind: "ask",
  questions: [
    {
      header: "Drafts",
      question: "Which drafts should I publish?",
      options: [
        { label: "Both", description: "Weekly sales and Returns" },
        { label: "Delete them", description: "Discards every draft" },
      ],
    },
    ...more,
  ],
  answers,
});
const answers = (...sets: object[]) => ({
  kind: "dipper.message",
  data: objectOf({ by: MAYA, sets }),
});

it.each(["write", "host"])("goes on with the typed request after an allowed %s", async (kind) => {
  const { conversation, harness, append } = await saved("auto");
  await append(shown("Two drafts are ready."));
  const message = await append(typed("Publish both."));
  await append(shown("Asking about the first."));
  await append(answers(permission("Allow", kind)));
  const said = {
    person: "Publish both.",
    agentBefore: "Two drafts are ready.",
    earlier: [{ person: "Rename weekly sales to Weekly revenue.", agentBefore: "" }],
  };
  expect(await saidIn(conversation)).toEqual(said);
  await append(answers(permission("Allow", kind)));
  expect(await saidIn(conversation)).toEqual(said);
  expect(await instructionIdFor(harness, String(conversation.id))).toBe(message.id);
  await append(typed("And the third."));
  expect(await saidIn(conversation)).toMatchObject({
    person: "And the third.",
    agentBefore: "Asking about the first.",
    earlier: [{ person: "Rename weekly sales to Weekly revenue." }, { person: "Publish both." }],
  });
});

it("never passes a refusal to reach an older request", async () => {
  const { conversation, harness, append } = await saved("auto");
  const refusal = answers(choice([{ question: 0, picked: ["Both"] }]), permission("Don't allow"));
  await append(refusal);
  expect(await saidIn(conversation)).toBeUndefined();
  await append(answers(permission("Allow")));
  expect(await saidIn(conversation)).toBeUndefined();
  const message = await append(typed("Load the orders."));
  expect(await saidIn(conversation)).toMatchObject({ person: "Load the orders.", earlier: [] });
  await append(answers(permission("Allow")));
  await append({
    kind: "dipper.followed",
    data: { line: "Done", carried: true, said: message.id },
  });
  expect(await instructionIdFor(harness, String(conversation.id))).toBe(message.id);
  await append(refusal);
  await append({
    kind: "dipper.followed",
    data: { line: "Done", carried: true, said: message.id },
  });
  expect(await saidIn(conversation)).toBeUndefined();
});

it("reads a picked answer as the person's words, with its question and no option they left", async () => {
  const { conversation, harness, append } = await saved("auto");
  await append(shown("Two drafts are ready."));
  const picked = await append(
    answers(permission("Allow"), choice([{ question: 0, picked: ["Both"], note: "today" }])),
  );
  const said = await saidIn(conversation);
  expect(said).toEqual({
    person: "Both (today)",
    agentBefore:
      'Two drafts are ready.\n\nWhich drafts should I publish?\n"Both": Weekly sales and Returns',
    picked: true,
    earlier: [{ person: "Rename weekly sales to Weekly revenue.", agentBefore: "" }],
  });
  expect(JSON.stringify(said)).not.toContain("Delete");
  expect(await instructionIdFor(harness, String(conversation.id))).toBe(picked.id);
});

it("numbers several answers, keeps typed ones and says which were left blank", async () => {
  const { conversation, append } = await saved("auto");
  const more = ["Load them now?", "Rename them?"].map((question) => ({
    header: "More",
    question,
    options: [
      { label: "Yes", description: "" },
      { label: "No", description: "" },
    ],
  }));
  await append(
    answers(
      choice(
        [
          { question: 0, other: "Only Returns" },
          { question: 2, picked: ["No"] },
        ],
        more,
      ),
    ),
  );
  expect(await saidIn(conversation)).toMatchObject({
    person: "1. Only Returns\n2. (left blank)\n3. No",
    agentBefore: "1. Which drafts should I publish?\n2. Load them now?\n3. Rename them?",
    picked: true,
  });
});

it("reads only the original instruction for a followed run or one-off routine", async () => {
  const { conversation, harness, append } = await saved("auto");
  await append(shown("The saved app?"));
  const message = await append(typed("Yes, that one"));
  await append(shown("A later answer"));
  await append(typed("Unrelated"));
  await append({
    kind: "dipper.followed",
    data: { line: "Done", carried: true, said: message.id },
  });
  expect(await instructionIdFor(harness, String(conversation.id))).toBe(message.id);
  expect(await saidIn(conversation)).toEqual({
    person: "Yes, that one",
    agentBefore: "The saved app?",
    earlier: [],
  });
  const routine = { routineId: "r", routineName: "Review", line: "Run", ran: true, at: "now" };
  await append({
    kind: "dipper.routine",
    data: { ...routine, kind: "one_off", prompt: "Do it once" },
  });
  expect(await saidIn(conversation)).toEqual({
    person: "Do it once",
    agentBefore: "",
    earlier: [],
  });
  await append({ kind: "dipper.routine", data: { ...routine, kind: "recurring" } });
  expect(await saidIn(conversation)).toBeUndefined();
});

it("treats old blanket approval as Manual even with a judge and keeps the audit trail", async () => {
  const t = await saved();
  const before = {
    callId: "call-0",
    line: "Ran in Approve all: Rename Weekly sales",
    probabilities: {},
    mode: "all",
  } as const;
  await t.harness.commit(async (tx) => {
    (await tx.doc(InfoDoc, t.conversation.id)).approval = "all";
    await recordUnasked(tx, t.conversation.id, before);
  }, context);
  expect(await approvalConversations(t.store, () => true).setting(t.conversation)).toMatchObject({
    approval: "manual",
  });
  expect(await t.runs(true)).toBe(false);
  expect(await t.runs(false)).toBe(false);
  expect(t.judge).not.toHaveBeenCalled();
  expect(await t.kept()).toEqual([before]);
});

it("keeps Auto's mode and line, with the judge's probabilities", async () => {
  const t = await saved("auto");
  expect(await t.runs(true)).toBe(true);
  expect(await t.kept()).toEqual([
    {
      callId: "call-1",
      line: "Ran without asking: Rename Weekly sales",
      probabilities: YES,
      mode: "auto",
    },
  ]);
});

it("reads a conversation saved before modes as Auto with a judge and Manual without", async () => {
  const t = await saved();
  expect((await t.harness.snapshot(InfoDoc, t.conversation.id, context))?.approval).toBe(undefined);
  expect(await approvalConversations(t.store, () => false).setting(t.conversation)).toMatchObject({
    approval: "manual",
  });
  expect(await t.runs(false)).toBe(false);
  expect(await t.kept()).toEqual([]);
  expect(await approvalConversations(t.store, () => true).setting(t.conversation)).toMatchObject({
    approval: "auto",
  });
  expect(await t.runs(true)).toBe(true);
  expect(t.judge).toHaveBeenCalledOnce();
  expect((await t.kept()).map(({ mode }) => mode)).toEqual(["auto"]);
});

it("still reads a record kept before modes, which has no mode", async () => {
  const before = {
    callId: "call-0",
    line: "Ran without asking: Archive Returns",
    probabilities: YES,
  };
  expect(Value.Check(Unasked, before)).toBe(true);
  const t = await saved("manual");
  await t.harness.commit(async (tx) => recordUnasked(tx, t.conversation.id, before), context);
  expect(await t.kept()).toEqual([before]);
});

it("asks in Auto when the preview says so, without asking the judge", async () => {
  const { runs, judge, kept } = await saved("auto");
  expect(await runs(true, true)).toBe(false);
  expect(judge).not.toHaveBeenCalled();
  expect(await kept()).toEqual([]);
  expect(await runs(true)).toBe(true);
});
