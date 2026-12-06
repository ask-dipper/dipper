// What Dipper keeps in the entry it adds when a followed run ends (concept/chat.md#a-followed-run),
// read apart from how the entry is written, so what reads a conversation needs nothing else of it.
import type { EntryRecord } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** The kind of the entry Dipper adds when a followed run ends. */
export const FOLLOWED_ENTRY = "dipper.followed";

/** What the entry for a run that ended keeps. */
export const FollowedEntryData = Type.Object({
  line: Type.String(),
  /** Whether the agent carried on. */
  carried: Type.Boolean(),
  /** Whether the owner was over the month's ceiling, so writing "go on" wouldn't help. */
  capped: Type.Optional(Type.Boolean()),
  /**
   * The ID of the entry holding the person's instruction in the turn that started the run: their
   * typed message, or a one-off routine's run. Left out when there was none, so a write asks.
   */
  said: Type.Optional(Type.Integer({ minimum: 1 })),
});

/** What an entry for a run that ended keeps for the chat. */
export type FollowedData = Static<typeof FollowedEntryData>;

/**
 * For an entry Dipper added for a run that ended, the ID of the entry holding the person's
 * instruction for the run, null when it has none; undefined for any other entry.
 */
export function followedSaidOf(entry: EntryRecord): number | null | undefined {
  const data: unknown = entry.data;
  if (entry.kind !== FOLLOWED_ENTRY) {
    return undefined;
  }
  return Value.Check(FollowedEntryData, data) ? (data.said ?? null) : null;
}
