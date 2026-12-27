// What Dipper keeps in the entry it writes when a routine runs (concept/routines.md), read apart
// from how the entry is written, so what reads a conversation needs nothing else of routines.
import type { EntryRecord } from "@earendil-works/pi-durable";
import Type from "typebox";
import { Value } from "typebox/value";

/** The kind of entry Dipper writes into a conversation when a routine runs. */
export const ROUTINE_ENTRY = "dipper.routine";

/** What a routine's entry keeps: the routine, when it ran, and the line the chat shows. */
export const RoutineEntryData = Type.Object({
  routineId: Type.String(),
  routineName: Type.String(),
  /** Whose routine it is, whose access its turn has. Older entries lack it: the chat's owner. */
  by: Type.Optional(Type.String()),
  inbox: Type.Optional(Type.String()),
  message: Type.Optional(Type.String()),
  kind: Type.Optional(Type.Union([Type.Literal("recurring"), Type.Literal("one_off")])),
  requestId: Type.Optional(Type.String()),
  at: Type.String(),
  line: Type.String(),
  ran: Type.Boolean(),
  manual: Type.Optional(Type.Boolean()),
  beforeCost: Type.Optional(Type.Number()),
  /** For a one-off routine's run: the prompt its person wrote, which a write there is judged on. */
  prompt: Type.Optional(Type.String()),
});

/**
 * What a routine's entry says of the turn it started: the prompt the person wrote, for a one-off
 * routine's run; null for a turn with no instruction of theirs, as a recurring routine's run; and
 * undefined for any other entry, or a note that the routine didn't run, which starts no turn.
 */
export function routineTurnOf(entry: EntryRecord): string | null | undefined {
  const data: unknown = entry.data;
  if (entry.kind !== ROUTINE_ENTRY) {
    return undefined;
  }
  if (!Value.Check(RoutineEntryData, data)) {
    return null;
  }
  if (!data.ran) {
    return undefined;
  }
  const prompt = data.kind === "one_off" ? (data.prompt ?? "").trim() : "";
  return prompt === "" ? null : prompt;
}
