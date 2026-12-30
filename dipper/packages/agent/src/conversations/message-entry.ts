// What Dipper keeps beside a person's message, in its transcript entry's data rather than in what
// the AI model reads (concept/chat.md#conversations): the words they typed, the files and bar they
// sent, and, for a message of answers, the questions and choices. The history is read back from
// here, so changing what the AI model is told never changes what the chat shows.
import type { EntryRecord, InputEntry, JsonObject } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Answered } from "./docs.ts";
import { BarSelection, CustomAppError, DriverNodeSelection, FileRef } from "../browser.ts";
import type { BarSelection as SentBar, DriverNodeSelection as SentNode } from "../browser.ts";

/** The kind of a person's message entry. */
export const MESSAGE_ENTRY = "dipper.message";

const MessageData = Type.Object({
  /** Who sent it, as personKey has them. One from before chats were shared has none: its owner. */
  by: Type.Optional(Type.String()),
  /** Who gave these answers, where the turn goes on as a routine they look after. */
  approver: Type.Optional(Type.String()),
  /** The ID the page sent the message with. */
  requestId: Type.Optional(Type.String()),
  /** What the person typed, without what Dipper adds for the AI model. */
  text: Type.Optional(Type.String()),
  typed: Type.Optional(Type.String()),
  files: Type.Optional(Type.Array(FileRef)),
  bar: Type.Optional(BarSelection),
  node: Type.Optional(DriverNodeSelection),
  /** The custom app's error the message is about, which is never part of the person's text. */
  appError: Type.Optional(CustomAppError),
  sets: Type.Optional(Type.Array(Answered)),
  /** Older entries refer to sets by index. */
  answered: Type.Optional(Type.Integer({ minimum: 0 })),
});
export type MessageData = Static<typeof MessageData>;

/** What is kept for a message, as the sender has it. */
export interface SentMessage {
  /** Whose access the turn it starts runs with (sender.ts). */
  readonly by: string;
  readonly approver?: string | undefined;
  readonly requestId?: string | undefined;
  readonly text?: string | undefined;
  readonly typed?: string | undefined;
  readonly files?: readonly Static<typeof FileRef>[] | undefined;
  readonly bar?: SentBar | undefined;
  readonly node?: SentNode | undefined;
  readonly appError?: CustomAppError | undefined;
  readonly sets?: readonly Static<typeof Answered>[] | undefined;
}

type Json = JsonObject[string];

/** The value as JSON, leaving out what JSON can't hold, as JSON.stringify does. */
function jsonOf(value: unknown): Json | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => jsonOf(item) ?? null);
  }
  return typeof value === "object" ? objectOf(value) : undefined;
}

/** An object as JSON holds it. */
export function objectOf(value: object): JsonObject {
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]: [string, unknown]) => {
      const json = jsonOf(item);
      return json === undefined ? [] : [[key, json]];
    }),
  );
}

/** The entry a person's message is placed as, with what the history reads back. */
export function messageEntry(sent: SentMessage): InputEntry {
  return { kind: MESSAGE_ENTRY, data: objectOf(sent) };
}

/** What Dipper kept beside the entry's message, or undefined for any other entry. */
export function messageDataOf(entry: Pick<EntryRecord, "kind" | "data">): MessageData | undefined {
  return entry.kind === MESSAGE_ENTRY && Value.Check(MessageData, entry.data)
    ? entry.data
    : undefined;
}
