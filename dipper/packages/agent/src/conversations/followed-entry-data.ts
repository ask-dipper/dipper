// What Dipper keeps in the entry it adds when a followed run ends (concept/chat.md#a-followed-run),
// read apart from how the entry is written, so what reads a conversation needs nothing else of it.
import { FunctionResult } from "@dipper/core";
import type { EntryRecord } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** The kind of the entry Dipper adds when a followed run ends. */
export const FOLLOWED_ENTRY = "dipper.followed";

/** What the entry for a run that ended keeps. */
export const FollowedEntryData = Type.Object({
  line: Type.String(),
  /** What a function's run worked out, for its card. */
  analysis: Type.Optional(FunctionResult),
  /** Who started the run, whose access the turn after it has. Older entries lack it: the owner. */
  by: Type.Optional(Type.String()),
  /** Whether the agent carried on. */
  carried: Type.Boolean(),
  /** Whether the owner was at a spending limit, so writing "go on" wouldn't help. */
  capped: Type.Optional(Type.Boolean()),
  /**
   * When the agent carried on, the ID of the entry holding the person's instruction in the turn
   * that started the run: their typed message, or a one-off routine's run. Left out when there was
   * none, so a write asks.
   */
  said: Type.Optional(Type.Integer({ minimum: 1 })),
});

/** What an entry for a run that ended keeps for the chat. */
export type FollowedData = Static<typeof FollowedEntryData>;

/**
 * What an entry Dipper added for a run that ended says of the turn it started: the ID of the entry
 * holding the person's instruction for the run, or null when it has none; undefined for any other
 * entry, or one that started no turn, since the agent didn't carry on.
 */
export function followedSaidOf(entry: EntryRecord): number | null | undefined {
  const data: unknown = entry.data;
  if (entry.kind !== FOLLOWED_ENTRY) {
    return undefined;
  }
  if (!Value.Check(FollowedEntryData, data)) {
    return null;
  }
  return data.carried ? (data.said ?? null) : undefined;
}
