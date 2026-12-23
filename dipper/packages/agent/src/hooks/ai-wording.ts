// What the agent asks before it changes the workspace's AI models
// (concept/models-and-usage.md#providers-and-keys): each model and setting as it becomes, with the
// price the agent gives for a model Dipper doesn't know, since limits count spend with it.
import { fieldsOf } from "@dipper/core";
import type { WritePreview } from "../runtime.ts";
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

/** What turning chat off or on does for everyone, which the person must not miss. */
const SWITCHED = {
  off: "Nobody can ask Dipper, here or in any other chat, until an admin turns chat on again in Settings. Routines and app summaries pause. Conversations, models, keys and limits are kept.",
  on: "Everyone can ask Dipper again. Routines and app summaries run again.",
} as const;

/** The question, which names the switch before anything else the call changes. */
function questionOf(to: keyof typeof SWITCHED | undefined, changes: number): string {
  if (to === undefined) {
    return "Change the AI models everyone uses?";
  }
  return `Turn AI chat ${to} for everyone${changes === 0 ? "" : " and change its AI models"}?`;
}

/** What the switch does, which waits on a server that was started with a model of its own. */
function switchWords(to: keyof typeof SWITCHED, pinnedModel: string | undefined): string {
  return pinnedModel === undefined
    ? SWITCHED[to]
    : `The server was started with ${pinnedModel}, so chat goes on for now. Once it's started without that model, this counts: ${SWITCHED[to]}`;
}

/** ai.models.set's wording: one sentence for each thing it changes. */
export function modelsWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const enabled = fields.get("enabled");
  const to = typeof enabled === "boolean" ? (enabled ? "on" : "off") : undefined;
  const changes = Object.entries(WORDS).flatMap(([key, words]) =>
    fields.has(key) ? [words(fields.get(key))] : [],
  );
  return {
    question: questionOf(to, changes.length),
    allowing: [
      ...(to === undefined ? [] : [switchWords(to, shown?.summary)]),
      ...changes,
      ...(to === undefined ? ["New chats use them straight away."] : []),
    ].join(" "),
  };
}
