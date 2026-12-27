// Whose turn a conversation is on (concept/chat.md#shared-chats). Each entry that starts a turn keeps
// who sent it, so the turn's access is read from the very message the AI model reads: it can't drift
// from it, and a restart finds it again. Never fall back on whoever wrote last or has the chat open.
import type { EntryRecord } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import { FOLLOWED_ENTRY, FollowedEntryData } from "./followed-entry-data.ts";
import { MESSAGE_ENTRY, messageDataOf } from "./message-entry.ts";
import { ROUTINE_ENTRY, RoutineEntryData } from "./routine-entry-data.ts";

/** All of an entry that says whose turn it starts. */
export type TurnEntry = Pick<EntryRecord, "kind" | "data">;

/** What an entry keeps of its turn: nothing when it starts none, else whose it is. */
type Turn = { readonly by?: string | undefined } | undefined;

function followedTurn(data: unknown): Turn {
  if (!Value.Check(FollowedEntryData, data)) {
    return {};
  }
  return data.carried ? { by: data.by } : undefined;
}

function routineTurn(data: unknown): Turn {
  if (!Value.Check(RoutineEntryData, data)) {
    return {};
  }
  return data.ran ? { by: data.by } : undefined;
}

/** How each kind of entry that can start a turn says so. */
const TURNS: Readonly<Record<string, (entry: TurnEntry) => Turn>> = {
  // A message Pi placed as its own, from before Dipper kept anything beside one.
  "pi.user": () => ({}),
  [MESSAGE_ENTRY]: (entry) => messageDataOf(entry) ?? {},
  [FOLLOWED_ENTRY]: ({ data }) => followedTurn(data),
  [ROUTINE_ENTRY]: ({ data }) => routineTurn(data),
};

/** Who sent what the newest turn answers, from the entries newest first. The owner, for a turn from before entries kept a sender. */
export async function senderIn(
  newestFirst: AsyncIterable<TurnEntry> | Iterable<TurnEntry>,
  owner: string,
): Promise<string> {
  for await (const entry of newestFirst) {
    const turn = TURNS[entry.kind]?.(entry);
    if (turn !== undefined) {
      return turn.by ?? owner;
    }
  }
  return owner;
}
