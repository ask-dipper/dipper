// The allowed writes this process is running now. The questions document marks a write as running
// in the commit that closes its question, and clears the mark once the write's result is kept. One
// process owns the storage at a time (concept/agent-runtime.md), so a mark this Harness never made
// was left by a process that stopped mid-write. That write may or may not have taken effect, so it
// is never run again: the next answer or message settles it, and the AI model is told to check.
import type { Draft } from "@earendil-works/chord";
import type { ConversationId, Harness } from "@earendil-works/pi-durable";
import type { QuestionsState } from "./docs.ts";
import { dipperNote } from "../content/notes.ts";

/** The sets whose writes each open Harness is running, as conversation and set ID. */
const live = new WeakMap<Harness, Set<string>>();

/** Where a write runs: the Harness that started it, and its conversation. */
export interface RunningIn {
  readonly harness: Harness;
  readonly conversation: ConversationId;
}

const keyOf = (at: RunningIn, setId: string): string => `${String(at.conversation)}\n${setId}`;

function liveIn(harness: Harness): Set<string> {
  const known = live.get(harness);
  if (known !== undefined) {
    return known;
  }
  const made = new Set<string>();
  live.set(harness, made);
  return made;
}

/** Marks the set's write as running in this process, before the commit that marks it ends. */
export function startRunning(at: RunningIn, setId: string): void {
  liveIn(at.harness).add(keyOf(at, setId));
}

/** Forgets the set's write once its result is kept, or keeping it failed. */
export function stopRunning(at: RunningIn, setId: string): void {
  liveIn(at.harness).delete(keyOf(at, setId));
}

/** What the AI model is told of a write cut off, after the person's words. */
function cutOffNote(setIds: readonly string[]): string {
  const which = setIds.join(", ");
  return dipperNote(
    `Dipper stopped while it was running what the person allowed in ${which}, so it may or may not have taken effect. Don't run it again: check what it changed, and tell the person what you find before you ask to run it again.`,
  );
}

/**
 * Settles the writes marked as running that no open Harness is running: their marks were left by
 * a process that stopped. Returns the note for the AI model about them, or undefined when there
 * are none. Called in a commit of the questions document.
 */
export function settleCutOff(doc: Draft<QuestionsState>, at: RunningIn): string | undefined {
  const running = doc.running ?? [];
  const keys = liveIn(at.harness);
  const cutOff = running.filter((setId) => !keys.has(keyOf(at, setId)));
  if (cutOff.length === 0) {
    return undefined;
  }
  doc.running = running.filter((setId) => !cutOff.includes(setId));
  return cutOffNote(cutOff);
}
