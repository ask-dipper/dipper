// Dipper follows the runs the in-app agent started (concept/data-stack.md#runs, "Followed runs"):
// every 15 seconds it reads each one as its conversation's owner, and once one ends it adds a line
// to the conversation, marked as Dipper's, and the agent carries on from there. Twenty turns in
// a row with no message from the person, that person at a spending limit, or no AI model that can
// answer, and Dipper adds the line alone. A person access.yaml no longer lists pauses following: the runs
// are kept, nobody is told, and following picks up again once they are listed (concept/chat.md#a-followed-run).
import {
  CommandError,
  followedNow,
  ifRefused,
  notFoundLine,
  type Context,
  type Followed,
} from "@dipper/core";
import { whenBusyIn } from "../conversations/turn-entry.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import { anyConversation, startTurnIn, type Store } from "../conversations/conversations.ts";
import {
  carriesOn,
  ended,
  followedIn,
  forgetFollowed,
  saidFor,
  stillFollowed,
  type FollowedIn,
} from "../conversations/followed-runs.ts";
import { FOLLOWED_ENTRY, type FollowedData } from "../conversations/followed-entry-data.ts";
import { objectOf } from "../conversations/message-entry.ts";
import { submissionOf } from "../conversations/messages.ts";
import { analysisOf, followedNote, type Told } from "./followed-entry.ts";

import { markUnrecorded } from "../conversations/usage-marks.ts";

const context = BACKGROUND_CONTEXT;

/** How often Dipper reads the runs it follows. */
const FOLLOW_EVERY_MS = 15_000;

/** What the follower needs from the open agent. */
export interface Following {
  readonly store: Store;
  readonly contextOf: (email: string) => Promise<Context>;
  /** Whether the workspace or the person is at a spending limit, so the AI model isn't called. */
  readonly capped: (owner: string, conversation: Conversation) => Promise<boolean>;
  /** Whether an AI model can answer in the conversation, so a note doesn't start a run that fails. */
  readonly canAnswer: (conversation: Conversation) => Promise<boolean>;
  /** Called before Dipper's note starts a run, and once it is sent, as for a person's message. */
  readonly beforeRun: (id: string) => Promise<void>;
  readonly afterRun: (owner: string, id: string, carries: boolean) => Promise<void>;
  readonly onError: (error: unknown) => void;
}

/**
 * What to announce, if the run ended or disappeared. Keep waiting while Dagster is down.
 * A run Dagster reports as not_found ends the follow so Dipper stops polling it.
 */
async function whatToTell(run: Followed, as: Context): Promise<Told | undefined> {
  try {
    const now = await followedNow(run, as);
    return now.ended ? { run, line: now.line, report: now.report } : undefined;
  } catch (error) {
    if (error instanceof CommandError) {
      return error.code === "not_found"
        ? { run, line: notFoundLine(run), report: undefined }
        : undefined;
    }
    throw error;
  }
}

/** The person's context, or undefined when access.yaml doesn't list them, which pauses following. */
async function personContext(following: Following, person: string): Promise<Context | undefined> {
  return following.contextOf(person).catch(ifRefused(undefined, "forbidden"));
}

interface Telling {
  readonly kept: FollowedIn;
  readonly conversation: Conversation;
  readonly told: Told;
  readonly requestId: string;
}

/**
 * Adds the note, and starts the agent's turn on it when it carries on. Says whether it does, or
 * undefined when the conversation was deleted meanwhile.
 */
async function addNote(
  { store, capped: isCapped, canAnswer, beforeRun }: Following,
  { kept, conversation, told, requestId }: Telling,
): Promise<boolean | undefined> {
  const capped = await isCapped(kept.owner, conversation);
  const carries = carriesOn(kept.quiet, capped) && (await canAnswer(conversation));
  const note = followedNote(told, carries);
  const instruction = carries ? saidFor(kept, told.run) : undefined;
  const data: FollowedData = {
    line: told.line,
    ...analysisOf(told.report),
    carried: carries,
    ...(capped ? { capped } : {}),
    ...(instruction === undefined ? {} : { said: instruction }),
  };
  const entry = { kind: FOLLOWED_ENTRY, data: objectOf(data) };
  if (!carries) {
    const said = { role: "user" as const, content: note, timestamp: store.now().getTime() };
    await conversation.submit(
      { type: "write", entry: { ...entry, model: [said] }, requestId },
      context,
    );
    return false;
  }
  const started = await startTurnIn(store, kept.owner, conversation, async () => {
    await beforeRun(kept.id);
    const whenBusy = await whenBusyIn(conversation);
    await conversation.submit(
      { type: "input", content: note, whenBusy, requestId, entry },
      context,
    );
  });
  return started ? true : undefined;
}

/**
 * Tells the conversation the run ended. The note carries a request ID made from the run, so a
 * process that stops after sending it and before forgetting the run never sends it twice: the next
 * one goes by the note that is there, whatever it would send by now. A conversation deleted since
 * the tick read it no longer follows the run, so it is told nothing.
 */
async function tell(
  following: Following,
  { kept, conversation }: Pick<Telling, "kept" | "conversation">,
  told: Told,
): Promise<boolean> {
  const { store } = following;
  if (!(await stillFollowed(store.harness, kept.id, told.run))) {
    return false;
  }
  const { owner } = kept;
  const requestId = `followed:${told.run.kind}:${told.run.id}`;
  const earlier = await submissionOf(conversation, requestId);
  const carries =
    earlier === undefined
      ? await addNote(following, { kept, conversation, told, requestId })
      : earlier.type === "input";
  if (carries === undefined) {
    return false;
  }
  const at = { id: kept.id, owner, at: store.now().toISOString() };
  await store.harness.commit(async (tx) => {
    if ((await ended(tx, { id: kept.id, run: told.run, carries })) && carries) {
      await markUnrecorded(tx, at);
    }
  }, context);
  // Even a note without a model turn can close the last wait of a routine.
  await following.afterRun(owner, kept.id, carries);
  return carries;
}

/** Reads one conversation's runs, and tells it of each that ended, one after another. */
async function followOne(following: Following, kept: FollowedIn): Promise<void> {
  const { store } = following;
  const conversation = await anyConversation(store, kept.id);
  if (conversation === undefined) {
    // Deleted: its runs go on, and no one is told.
    await store.harness.commit(async (tx) => forgetFollowed(tx, kept.id), context);
    return;
  }
  let quiet = kept.quiet;
  for (const run of kept.runs) {
    const as = await personContext(following, kept.owner);
    const told = as === undefined ? undefined : await whatToTell(run, as);
    if (told !== undefined) {
      const carried = await tell(following, { kept: { ...kept, quiet }, conversation }, told);
      quiet += carried ? 1 : 0;
    }
  }
}

/** Reads every followed run once. A failure in one conversation leaves the others be. */
async function followAll(following: Following): Promise<void> {
  for (const kept of await followedIn(following.store.harness)) {
    try {
      await followOne(following, kept);
    } catch (error) {
      following.onError(error);
    }
  }
}

/**
 * Reads the followed runs every 15 seconds until the returned function is called. Each reading
 * starts once the last has finished, so two never overlap.
 */
export function startFollowing(following: Following): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const next = (): void => {
    if (!stopped) {
      timer = setTimeout(tick, FOLLOW_EVERY_MS);
      timer.unref();
    }
  };
  const tick = (): void => {
    followAll(following)
      .catch((error: unknown) => {
        if (!stopped) {
          following.onError(error);
        }
      })
      .finally(next);
  };
  next();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
