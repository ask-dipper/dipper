import { defineDoc } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import { Questions, type QuestionsState } from "./docs.ts";

export const QuestionsDoc = defineDoc<QuestionsState>({
  kind: "dipper.questions",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => Value.Create(Questions),
  checkpointWhen: () => true,
});
