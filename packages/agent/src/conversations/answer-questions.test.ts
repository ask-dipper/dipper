import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { expect, it, onTestFinished, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { RunAllowed } from "../hooks/allowed.ts";
import { ALLOW_ALWAYS_ROUTINE } from "./permission-choices.ts";
import { answerQuestions } from "./answer-questions.ts";
import { createConversation, ownConversation, type Store } from "./conversations.ts";
import { QuestionsDoc } from "./docs.ts";

const context = BACKGROUND_CONTEXT;

it("recovers an approved write when saving its standing grant failed before launch", async () => {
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
  const otherQuestion = {
    header: "Details",
    question: "Include details?",
    options: [
      { label: "Yes", description: "Include them." },
      { label: "No", description: "Leave them out." },
    ],
  };
  await conversation.commit(async (tx) => {
    const questions = await tx.doc(QuestionsDoc, conversation.id);
    questions.open = [
      {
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
      },
      { id: "details", kind: "ask", questions: [otherQuestion] },
      { id: "remaining", kind: "ask", questions: [otherQuestion] },
    ];
  }, context);
  const run = vi.fn<RunAllowed>();
  expect(
    (
      await rejectionOf(
        answerQuestions(store, owner, id, {
          questionsId: "write-rename",
          answers: [{ question: 0, picked: [ALLOW_ALWAYS_ROUTINE] }],
          run,
          onGrant: async () => Promise.reject(new Error("Could not save permission.")),
        }),
      )
    ).message,
  ).toMatch("Could not save permission.");

  expect(
    await answerQuestions(store, owner, id, {
      questionsId: "details",
      answers: [{ question: 0, picked: ["Yes"] }],
      run,
    }),
  ).toEqual({ ok: true });
  const recovered = await harness.snapshot(QuestionsDoc, conversation.id, context);
  expect(recovered?.running).toEqual([]);
  expect(recovered?.pending.join(" ")).toContain("Don't run it again");
  expect(run).not.toHaveBeenCalled();
});
