import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { expect, it, onTestFinished, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { RunAllowed } from "./write-answer.ts";
import { ALLOW_ALWAYS_ROUTINE } from "./permission-choices.ts";
import { answerQuestions } from "./answer-questions.ts";
import { createConversation, ownConversation, type Store } from "./conversations.ts";
import { closedForChat, openQuestions, questionSnapshot } from "./questions-state.ts";

const context = BACKGROUND_CONTEXT;

async function setup() {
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
  };
  const owner = "sam@acme.com";
  const { id } = await createConversation(store, owner);
  const conversation = await ownConversation(store, owner, id);
  await conversation.commit(async (tx) => {
    await openQuestions(tx, conversation.id, {
      id: "write-rename",
      kind: "write",
      questions: [
        {
          header: "Rename",
          question: "Rename Weekly sales?",
          options: [
            { label: "Allow once", description: "Rename it now." },
            { label: ALLOW_ALWAYS_ROUTINE, description: "Allow this routine to rename it." },
            { label: "Don't allow", description: "Leave the title alone." },
          ],
        },
      ],
      call: { command: "app.set", input: '{"app":"weekly-sales","title":"Sales"}' },
      routineGrant: {
        routineId: "r-1",
        command: "app.set",
        target: "app:weekly-sales",
        label: "Rename Weekly sales",
      },
    });
  }, context);
  vi.spyOn(harness, "conversation").mockResolvedValue(conversation);
  const run = vi.fn<RunAllowed>().mockResolvedValue({ ok: true, result: "Renamed the app." });
  const allow = async (onGrant?: () => Promise<void>) =>
    answerQuestions(store, owner, id, {
      questionsId: "write-rename",
      answers: [{ question: 0, picked: [ALLOW_ALWAYS_ROUTINE] }],
      run,
      onGrant,
    });
  return { harness, conversation, run, allow, store, owner, id };
}

it("leaves the write open if saving the grant failed before launch", async () => {
  const { harness, conversation, run, allow } = await setup();
  const failure = await rejectionOf(
    allow(async () => Promise.reject(new Error("Could not save permission."))),
  );
  expect(failure.message).toContain("Could not save permission.");
  expect(failure.message).toContain("did not run");
  const recovered = await questionSnapshot(harness, conversation.id, context);
  expect(recovered?.running ?? []).toEqual([]);
  expect(recovered?.open).toHaveLength(1);
  expect(run).not.toHaveBeenCalled();
  const submit = vi.spyOn(conversation, "submit");
  const grant = vi.fn(async () => Promise.resolve());
  expect(await allow(grant)).toEqual({ ok: true });
  expect(grant).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledTimes(1);
  const sent = submit.mock.calls[0]?.[0];
  expect(sent?.requestId).toBe("answers:write-rename");
  expect(sent?.type === "input" ? sent.content : undefined).toContain("Renamed the app.");
});

it("retries only delivery after a write finished and submission failed", async () => {
  const { conversation, run, allow } = await setup();
  const submit = vi.spyOn(conversation, "submit").mockRejectedValueOnce(new Error("offline"));
  expect((await rejectionOf(allow())).message).toContain("offline");
  expect(await allow()).toEqual({ ok: true });
  expect(await allow()).toMatchObject({ ok: false, closed: true });
  expect(run).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[1]?.[0]).toEqual(submit.mock.calls[0]?.[0]);
  const sent = submit.mock.calls[1]?.[0];
  expect(sent?.requestId).toBe("answers:write-rename");
  expect(sent?.type === "input" ? sent.content : undefined).toContain("Renamed the app.");
});

it("delivers a saved choice after a failed submit, then keeps it only in the transcript", async () => {
  const { harness, conversation, run, store, owner, id } = await setup();
  const submit = vi.spyOn(conversation, "submit").mockRejectedValueOnce(new Error("offline"));
  const refuse = async () =>
    answerQuestions(store, owner, id, {
      questionsId: "write-rename",
      answers: [{ question: 0, picked: ["Don't allow"] }],
      run,
    });
  expect((await rejectionOf(refuse())).message).toContain("offline");
  const failed = await questionSnapshot(harness, conversation.id, context);
  expect(failed?.deliveries).toHaveLength(1);
  expect(failed && closedForChat(failed)).toEqual({});
  expect(await refuse()).toEqual({ ok: true });
  expect(submit.mock.calls[1]?.[0]).toEqual(submit.mock.calls[0]?.[0]);
  expect(run).not.toHaveBeenCalled();
  const delivered = await questionSnapshot(harness, conversation.id, context);
  expect(delivered?.deliveries).toEqual([]);
  expect(delivered && closedForChat(delivered)).toEqual({ "write-rename": owner });
  expect(delivered?.answered).toBeUndefined();
  expect(delivered?.settled).toEqual([]);
});
