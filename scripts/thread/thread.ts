// A conversation as the reader's rows store it: Dipper's info about it and its transcript, each
// entry checked against the message shapes pi-ai writes. An entry of another shape stays raw, so
// a newer Pi still reads.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Row } from "./read.ts";

const Text = Type.Object({ type: Type.Literal("text"), text: Type.String() });
const Thinking = Type.Object({ type: Type.Literal("thinking"), thinking: Type.String() });
const ToolCall = Type.Object({
  type: Type.Literal("toolCall"),
  id: Type.String(),
  name: Type.String(),
  arguments: Type.Unknown(),
});
const Image = Type.Object({ type: Type.Literal("image"), mimeType: Type.String() });
const Block = Type.Union([Text, Thinking, ToolCall, Image, Type.Object({ type: Type.String() })]);
const Blocks = Type.Array(Block);
/** One block of a message's content. */
export type Block = Static<typeof Block>;

const Usage = Type.Object({
  input: Type.Number(),
  output: Type.Number(),
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
  cost: Type.Object({ total: Type.Number() }),
});
const Tools = Type.Array(Type.Object({ name: Type.String() }));

const Message = Type.Union([
  Type.Object({
    role: Type.Literal("user"),
    content: Type.Union([Type.String(), Blocks]),
    timestamp: Type.Number(),
  }),
  Type.Object({
    role: Type.Literal("assistant"),
    content: Blocks,
    timestamp: Type.Number(),
    provider: Type.Optional(Type.String()),
    model: Type.Optional(Type.String()),
    usage: Type.Optional(Usage),
    stopReason: Type.Optional(Type.String()),
    errorMessage: Type.Optional(Type.String()),
    durationMs: Type.Optional(Type.Number()),
  }),
  Type.Object({
    role: Type.Literal("toolResult"),
    toolCallId: Type.String(),
    toolName: Type.String(),
    content: Blocks,
    isError: Type.Boolean(),
    timestamp: Type.Number(),
    durationMs: Type.Optional(Type.Number()),
  }),
  Type.Object({
    role: Type.Literal("system"),
    sections: Type.Record(Type.String(), Type.String()),
    timestamp: Type.Number(),
    toolsAdded: Type.Optional(Tools),
    toolsRemoved: Type.Optional(Tools),
  }),
]);
/** A transcript message, as pi-ai writes it. */
export type Message = Static<typeof Message>;

const Stored = Type.Object({ kind: Type.String(), model: Type.Array(Type.Unknown()) });

/** One transcript entry: its messages, or the raw record when they have an unknown shape. */
export type Entry =
  | { readonly id: number; readonly kind: string; readonly messages: readonly Message[] }
  | { readonly id: number; readonly raw: string };

const Info = Type.Partial(
  Type.Object({
    owner: Type.String(),
    title: Type.String(),
    createdAt: Type.String(),
    updatedAt: Type.String(),
  }),
);
/** Dipper's info about the conversation: whose it is, its title, and its times. */
type Info = Static<typeof Info>;

const Delta = Type.Array(Type.Array(Type.Unknown()));
const Doc = Type.Record(Type.String(), Type.Unknown());

/** A stored conversation. */
export interface Thread {
  readonly id: string;
  readonly schema: number | undefined;
  readonly exists: boolean;
  readonly removed: boolean;
  readonly info: Info;
  readonly entries: readonly Entry[];
}

function entryOf({ seq, value }: Row): Entry {
  const record: unknown = JSON.parse(value);
  if (!Value.Check(Stored, record)) {
    return { id: seq, raw: value };
  }
  const messages = record.model.filter((message) => Value.Check(Message, message));
  return messages.length === record.model.length
    ? { id: seq, kind: record.kind, messages }
    : { id: seq, raw: value };
}

/** Sets the top-level keys a document delta sets. Other changes don't touch Dipper's info. */
function applyDelta(info: Record<string, unknown>, text: string): void {
  const delta: unknown = JSON.parse(text);
  for (const [op, path, value] of Value.Check(Delta, delta) ? delta : []) {
    if (op === "s" && Array.isArray(path) && path.length === 1 && typeof path[0] === "string") {
      info[path[0]] = value;
    }
  }
}

/** The info document as its latest base and the deltas after it leave it. */
function infoOf(rows: readonly Row[]): Info {
  const revisions = rows
    .filter(({ part }) => part === "base" || part === "delta")
    .toSorted((a, b) => a.seq - b.seq);
  const base = revisions.findLastIndex(({ part }) => part === "base");
  if (base === -1) {
    return {};
  }
  const parsed: unknown = JSON.parse(revisions[base]?.value ?? "{}");
  const info: Record<string, unknown> = Value.Check(Doc, parsed) ? { ...parsed } : {};
  for (const delta of revisions.slice(base + 1)) {
    applyDelta(info, delta.value);
  }
  return Value.Check(Info, info) ? info : {};
}

/** The conversation the rows describe. */
export function threadOf(id: string, rows: readonly Row[]): Thread {
  const schema = rows.find(({ part }) => part === "schema")?.value;
  return {
    id,
    schema: schema === undefined ? undefined : Number(schema),
    exists: rows.some(({ part }) => part === "conversation"),
    removed: rows.some(({ part }) => part === "removed"),
    info: infoOf(rows),
    entries: rows.filter(({ part }) => part === "entry").map(entryOf),
  };
}
