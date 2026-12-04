// The few requests Dipper settles itself, without the AI model (concept/agent-runtime.md#phrases):
// a message that is exactly one of a phrase's words runs its command as the person and gets its
// fixed reply. Only exact phrases match, after trimming, lowercasing, and dropping punctuation at
// the end, so anything said another way goes to the AI model as usual.
import { commands } from "@dipper/core";
import type { EntryRecord } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** A request Dipper settles itself. Adding one is adding an entry to PHRASES. */
export interface Phrase {
  /** The messages that ask for it, lowercase and without punctuation at the end. */
  readonly phrases: readonly string[];
  /** The command it runs, which only reads, so the person is never asked first. */
  readonly command: string;
  readonly input: Readonly<Record<string, string>>;
  /** What the agent answers once the command worked. */
  readonly reply: string;
}

export const PHRASES: readonly Phrase[] = [
  {
    phrases: ["dark mode"],
    command: "view.set",
    input: { mode: "dark" },
    reply: "Switched to dark mode.",
  },
  {
    phrases: ["light mode"],
    command: "view.set",
    input: { mode: "light" },
    reply: "Switched to light mode.",
  },
  {
    phrases: ["open settings"],
    command: "view.open",
    input: { page: "settings" },
    reply: "Opened Settings.",
  },
];

/** A message as phrases are written: trimmed, lowercase, without punctuation at the end. */
function normalized(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.!?,;:]+$/u, "")
    .trimEnd();
}

/** The phrase the message is exactly, or undefined. */
export function matchPhrase(text: string, table: readonly Phrase[] = PHRASES): Phrase | undefined {
  const said = normalized(text);
  return table.find(({ phrases }) => phrases.includes(said));
}

/**
 * Throws when a phrase runs a command that isn't a read. A write is asked about first
 * (hooks/writes.ts), and a phrase runs without asking, so none may name one.
 */
export function checkPhrases(table: readonly Phrase[] = PHRASES): void {
  for (const { phrases, command } of table) {
    if (commands.find(({ name }) => name === command)?.effects !== "read") {
      throw new Error(`The phrase "${phrases.join('", "')}" runs ${command}, which isn't a read.`);
    }
  }
}

/** The kind of the entry a settled phrase writes. */
export const PHRASE_ENTRY = "dipper.phrase";

/** What the chat draws of a settled phrase: the step, its result's text blocks, and the reply. */
const Settled = Type.Object({
  callId: Type.String(),
  command: Type.String(),
  reply: Type.String(),
  blocks: Type.Array(Type.String()),
  requestId: Type.Optional(Type.String()),
});

export type SettledPhrase = Static<typeof Settled>;

/** The settled phrase an entry holds, or undefined for any other entry. */
export function phraseOf(entry: EntryRecord | undefined): SettledPhrase | undefined {
  if (entry?.kind !== PHRASE_ENTRY) {
    return undefined;
  }
  const data: unknown = entry.data;
  return Value.Check(Settled, data) ? data : undefined;
}
