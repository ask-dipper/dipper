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
  kind: Type.Optional(Type.Union([Type.Literal("recurring"), Type.Literal("one_off")])),
  requestId: Type.Optional(Type.String()),
  at: Type.String(),
  line: Type.String(),
  ran: Type.Boolean(),
  /** For a one-off routine's run: the prompt its person wrote, which a write there is judged on. */
  prompt: Type.Optional(Type.String()),
});

/**
 * The prompt the person wrote for the one-off routine whose run the entry started, or undefined
 * for any other entry, such as a recurring routine's run or a note that it didn't run.
 */
export function oneOffPromptOf(entry: EntryRecord): string | undefined {
  const data: unknown = entry.data;
  if (entry.kind !== ROUTINE_ENTRY || !Value.Check(RoutineEntryData, data)) {
    return undefined;
  }
  const prompt = data.kind === "one_off" && data.ran ? (data.prompt ?? "").trim() : "";
  return prompt === "" ? undefined : prompt;
}
