// What Dipper keeps of a write it let run unasked, and that records and conversations saved before
// approval modes still read (concept/commands.md).
import { openWorkspace } from "../test/fixtures.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { expect, it, onTestFinished, vi } from "bun:test";
import { Value } from "typebox/value";
import { approvalConversations } from "../conversations/approval-mode.ts";
import { createConversation, ownConversation, type Store } from "../conversations/conversations.ts";
import { InfoDoc, Unasked } from "../conversations/docs.ts";
import { questionSnapshot, recordUnasked } from "../conversations/questions-state.ts";
import type { ApprovalMode } from "../browser.ts";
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
  const runs = async (hasJudge: boolean) =>
    runsUnasked(
      { harness: () => harness, ...(hasJudge ? { judge } : {}) },
      RENAME,
      { conversationId: conversation.id },
      context,
    );
  const kept = async () =>
    (await questionSnapshot(harness, conversation.id, context))?.recentUnasked ?? [];
  return { store, harness, conversation, judge, runs, kept };
}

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
