// The allowed writes this process is seeing through now, so that whoever waits for a conversation
// to settle waits for them too: the AI model is idle while one runs, and its reply follows. The
// kernel, and not this, says what became of a write (allowed-work.ts).
import type { ConversationId, Harness } from "@earendil-works/pi-durable";

const live = new WeakMap<Harness, Map<ConversationId, Set<Promise<unknown>>>>();

/** Where a write runs: the Harness that has its conversation, and the conversation. */
export interface RunningIn {
  readonly harness: Harness;
  readonly conversation: ConversationId;
}

function worksIn({ harness, conversation }: RunningIn): Set<Promise<unknown>> {
  const all = live.get(harness) ?? new Map<ConversationId, Set<Promise<unknown>>>();
  live.set(harness, all);
  const here = all.get(conversation) ?? new Set();
  all.set(conversation, here);
  return here;
}

/** Sees the work through, with the conversation counted as busy until it is over. */
export async function whileRunning<T>(at: RunningIn, work: () => Promise<T>): Promise<T> {
  const here = worksIn(at);
  const going = work();
  here.add(going);
  try {
    return await going;
  } finally {
    here.delete(going);
  }
}

/** Waits for the conversation's running writes. False when there are none. */
export async function runningOver(at: RunningIn): Promise<boolean> {
  const here = [...worksIn(at)];
  await Promise.allSettled(here);
  return here.length > 0;
}
