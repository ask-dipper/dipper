// --wait (concept/commands.md): after a command marked `starts: "run"`, the CLI reads the runs it
// started until each ends, says how each ended, and fails unless every one succeeded. The command
// itself answers at once, as without --wait; only the CLI waits.
import {
  followedNow,
  startedRuns,
  type Context,
  type FollowedEnd,
  type FollowedNow,
} from "@dipper/core";

/** How often the CLI reads a run it waits on, as the chat does. */
export const WAIT_EVERY_MS = 15_000;

/** How the CLI waits between reads and says what it waits on. Tests pass a pause that returns. */
export interface Waiting {
  readonly pause: (ms: number) => Promise<void>;
  readonly say: (text: string) => void;
}

/** One run the command started, as it ended. */
interface Ended {
  readonly status: FollowedEnd["report"]["status"];
  readonly line: string;
  readonly run: FollowedEnd["report"];
}

export const pauseFor = async (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function untilEnded(
  read: () => Promise<FollowedNow>,
  waiting: Waiting,
): Promise<FollowedEnd> {
  for (;;) {
    const now = await read();
    if (now.ended) {
      return now;
    }
    await waiting.pause(WAIT_EVERY_MS);
  }
}

/**
 * Waits on every run the command's result names, in turn, and returns how each ended. A command
 * that started nothing, such as a history load whose days were all loaded, returns none.
 */
export async function waitOnRuns(
  call: { readonly input: unknown; readonly result: unknown },
  context: Context,
  waiting: Waiting,
): Promise<Ended[]> {
  const ended: Ended[] = [];
  for (const followed of startedRuns(call.input, call.result)) {
    waiting.say(`Waiting for run ${followed.id} to end.`);
    const now = await untilEnded(async () => followedNow(followed, context), waiting);
    waiting.say(now.line);
    ended.push({ status: now.report.status, line: now.line, run: now.report });
  }
  if (ended.length === 0) {
    waiting.say("The command started no run, so there is nothing to wait for.");
  }
  return ended;
}

/** Whether every run ended well. */
export const allSucceeded = (ended: readonly Ended[]): boolean =>
  ended.every(({ status }) => status === "succeeded");
