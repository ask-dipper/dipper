// --wait (concept/commands.md): after a command marked `starts: "run"`, the CLI reads the runs it
// started until each ends, says how each ended, and fails unless every one succeeded. The command
// itself answers at once, as without --wait; only the CLI waits. It reads them through the same
// caller the command went to, so it waits on a hosted Dipper's runs too.
import {
  followedThrough,
  startedRuns,
  type FollowedEnd,
  type FollowedNow,
  type ReadsCommand,
} from "@dipper/core";
import { ServerError } from "./remote/errors.ts";

/** How often the CLI reads a run it waits on, as the chat does. */
const WAIT_EVERY_MS = 15_000;

/** Reads in a row that may fail to reach the server, such as while it restarts, before giving up. */
const MISSED_READS = 8;

/** How the CLI waits between reads and says what it waits on. Tests pass a pause that returns. */
interface Waiting {
  readonly pause: (ms: number) => Promise<void>;
  readonly say: (text: string) => void;
}

/** One run the command started, as it ended. */
interface Ended {
  readonly status: FollowedEnd["report"]["status"];
  readonly line: string;
  readonly run: FollowedEnd["report"];
}

async function untilEnded(
  read: () => Promise<FollowedNow>,
  waiting: Waiting,
): Promise<FollowedEnd> {
  let missed = 0;
  for (;;) {
    try {
      const now = await read();
      if (now.ended) {
        return now;
      }
      missed = 0;
    } catch (error) {
      missed += 1;
      if (!(error instanceof ServerError) || !error.passing || missed >= MISSED_READS) {
        throw error;
      }
      waiting.say(`${error.message} Reading the run again.`);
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
  reads: ReadsCommand,
  waiting: Waiting,
): Promise<Ended[]> {
  const ended: Ended[] = [];
  for (const followed of startedRuns(call.input, call.result)) {
    waiting.say(`Waiting for run ${followed.id} to end.`);
    const now = await untilEnded(async () => followedThrough(followed, reads), waiting);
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
