// What the agent asks before it changes the workspace's AI models
// (concept/models-and-usage.md#providers-and-keys): each model and setting as it becomes, with the
// price the agent gives for a model Dipper doesn't know, since limits count spend with it.
import { fieldsOf } from "../conversations/write-input.ts";
import type { Wording } from "./approval.ts";

function priceWords(details: unknown): string {
  const price = fieldsOf(fieldsOf(details).get("price"));
  const parts = [
    ["for what it reads", price.get("input")],
    ["for what it writes", price.get("output")],
    ["for what it reads from its cache", price.get("cacheRead")],
    ["for what it writes to its cache", price.get("cacheWrite")],
  ].flatMap(([what, usd]) => (typeof usd === "number" ? [`$${String(usd)} ${String(what)}`] : []));
  return parts.length === 0
    ? ""
    : ` Dipper counts ${parts.join(", ")}, per million tokens, unless it knows its price.`;
}

function modelWords(role: string, choice: unknown): string {
  if (choice === null) {
    return `The ${role} model goes back to Dipper's default.`;
  }
  const fields = fieldsOf(choice);
  return `The ${role} model becomes ${String(fields.get("model"))}.${priceWords(fields.get("details"))}`;
}

function thinkingWords(role: string, level: unknown): string {
  return typeof level === "string"
    ? `The ${role} model's thinking becomes ${level}.`
    : `The ${role} model's thinking goes back to the default.`;
}

const WORDS: Readonly<Record<string, (value: unknown) => string>> = {
  regular: (choice) => modelWords("regular", choice),
  fast: (choice) => modelWords("fast", choice),
  routing: (on) =>
    on === true
      ? "Simple questions go to the fast model."
      : "Every question goes to the regular model.",
  thinking: (level) => thinkingWords("regular", level),
  fastThinking: (level) => thinkingWords("fast", level),
};

/** ai.models.set's wording: one sentence for each thing it changes. */
export function modelsWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  return {
    question: "Change the AI models everyone uses?",
    allowing: [
      ...Object.entries(WORDS).flatMap(([key, words]) =>
        fields.has(key) ? [words(fields.get(key))] : [],
      ),
      "New chats use them straight away.",
    ].join(" "),
  };
}
