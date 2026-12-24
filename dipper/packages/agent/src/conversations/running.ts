// The allowed writes this process is running now. The questions document marks a write as running
// in the commit that closes its question, and clears the mark once the write's result is kept. One
// process owns the storage at a time (concept/agent-runtime.md), so a mark this Harness never made
// was left by a process that stopped mid-write. That write may or may not have taken effect, so it
// is never run again: the next answer or message settles it, and the AI model is told to check.
// A run being stopped is marked here too, since what waits in the queue may start another (runtime.ts).
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, ConversationId, Harness } from "@earendil-works/pi-durable";
import { dipperNote } from "../content/notes.ts";

/** A write running or a run stopping now, and what resolves once it is over. */
interface Live {
  readonly conversation: ConversationId;
  readonly over: PromiseWithResolvers<undefined>;
}

/** What each open Harness is running or stopping, by conversation and set or stop ID. */
const live = new WeakMap<Harness, Map<string, Live>>();

/** Where a write runs: the Harness that started it, and its conversation. */
export interface RunningIn {
  readonly harness: Harness;
  readonly conversation: ConversationId;
}

const keyOf = (at: RunningIn, setId: string): string => `${String(at.conversation)}\n${setId}`;

function liveIn(harness: Harness): Map<string, Live> {
  const known = live.get(harness);
  if (known !== undefined) {
    return known;
  }
  const made = new Map<string, Live>();
  live.set(harness, made);
  return made;
}

/** Marks the set's write as running in this process, before the commit that marks it ends. */
export function startRunning(at: RunningIn, setId: string): void {
  const { conversation } = at;
  liveIn(at.harness).set(keyOf(at, setId), { conversation, over: Promise.withResolvers() });
}

/** Forgets the set's write once its result is kept, or keeping it failed. */
export function stopRunning(at: RunningIn, setId: string): void {
  const running = liveIn(at.harness);
  const key = keyOf(at, setId);
  running.get(key)?.over.resolve(undefined);
  running.delete(key);
}

/** Waits for the conversation's running writes and stops. False when there are none. */
async function runningOver({ harness, conversation }: RunningIn): Promise<boolean> {
  const running = [...liveIn(harness).values()].filter(
    (each) => each.conversation === conversation,
  );
  await Promise.all(running.map(async ({ over }) => over.promise));
  return running.length > 0;
}

/**
 * Resolves once nothing is going on. The AI model is idle while a write the person allowed runs, or
 * for a moment as a run stops, and a run may follow either.
 */
export async function quiet(harness: Harness, conversation: Conversation): Promise<void> {
  do {
    await conversation.waitForIdle(BACKGROUND_CONTEXT);
  } while (await runningOver({ harness, conversation: conversation.id }));
}

/** What the AI model is told of a write cut off, after the person's words. */
function cutOffNote(setIds: readonly string[]): string {
  const which = setIds.join(", ");
  return dipperNote(
    `Dipper stopped while it was running what the person allowed in ${which}, so it may or may not have taken effect. Don't run it again: check what it changed, and tell the person what you find before you ask to run it again.`,
  );
}

/** Writes left behind by a stopped process. */
export function interrupted(
  running: readonly string[],
  at: RunningIn,
): { remaining: string[]; note: string } | undefined {
  const keys = liveIn(at.harness);
  const cutOff = running.filter((setId) => !keys.has(keyOf(at, setId)));
  if (cutOff.length === 0) {
    return undefined;
  }
  return { remaining: running.filter((id) => !cutOff.includes(id)), note: cutOffNote(cutOff) };
}
