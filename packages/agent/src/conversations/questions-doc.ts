// Alone in its file so the import check can hold every change to questions-state.ts.
import { Value } from "typebox/value";
import { latestDoc, Questions, type QuestionsState } from "./docs.ts";

export const QuestionsDoc = latestDoc<QuestionsState>("dipper.questions", "initial", () =>
  Value.Create(Questions),
);
