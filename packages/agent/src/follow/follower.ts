// Dipper follows the runs the in-app agent started (concept/data-stack.md#runs, "Followed runs"):
// every 15 seconds it reads each one as its conversation's owner, and once one ends it adds a line
// to the conversation, marked as Dipper's, and the agent carries on from there. Five turns in a
// row with no message from the person, an owner at a spending limit, or no AI model that can answer,
// and Dipper adds the line alone. An owner access.yaml no longer lists pauses following: the runs
// are kept, nobody is told, and following picks up again once they are listed (concept/chat.md#a-followed-run).
import {
  CommandError,
  followedNow,
  notFoundLine,
  type Context,
  type Followed,
  type FollowedNow,
} from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import { findConversation, type Store } from "../conversations/conversations.ts";
import {
  carriesOn,
  ended,
  followedIn,
  forgetFollowed,
  saidFor,
  stillFollowed,
  type FollowedIn,
} from "./follow.ts";
import { FOLLOWED_ENTRY, type FollowedData } from "./followed-entry-data.ts";
import { followedNote, type Told } from "./followed-entry.ts";

import { markUnrecorded } from "../conversations/usage-marks.ts";

const context = BACKGROUND_CONTEXT;

/** How often Dipper reads the runs it follows. */
const FOLLOW_EVERY_MS = 15_000;

/** What the follower needs from the open agent. */
export interface Following {
  readonly store: Store;
  readonly contextOf: (email: string) => Promise<Context>;
  /** Whether the workspace or the owner is at a spending limit, so the AI model isn't called. */
  readonly capped: (owner: string, conversation: Conversation) => Promise<boolean>;
  /** Whether an AI model can answer in the conversation, so a note doesn't start a run that fails. */
  readonly canAnswer: (conversation: Conversation) => Promise<boolean>;
  /** Called before Dipper's note starts a run, and once it is sent, as for a person's message. */
  readonly beforeRun: (id: string) => Promise<void>;
  readonly afterRun: (owner: string, id: string, carries: boolean) => Promise<void>;
  readonly onError: (error: unknown) => void;
  /** Reads how a run stands as the person. Left out, through run.get and load.history. */
  readonly read?: (run: Followed, as: Context) => Promise<FollowedNow>;
  readonly every?: number;
}

/**
 * What to announce, if the run ended or disappeared. Keep waiting while Dagster is down.
 * A run Dagster reports as not_found ends the follow so Dipper stops polling it.
 */
async function whatToTell(
  following: Following,
  run: Followed,
  as: Context,
): Promise<Told | undefined> {
  try {
    const now = await (following.read ?? followedNow)(run, as);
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

/** The owner's context, or undefined when access.yaml doesn't list them, which pauses following. */
async function ownerContext(following: Following, owner: string): Promise<Context | undefined> {
  try {
    return await following.contextOf(owner);
  } catch (error) {
    if (error instanceof CommandError && error.code === "forbidden") {
      return undefined;
    }
    throw error;
  }
}

/**
 * Tells the conversation the run ended. The note carries a request ID made from the run, so a
 * process that stops after sending it and before forgetting the run never sends it twice. A
 * conversation deleted since the tick read it no longer follows the run, so it is told nothing.
 */
async function tell(
  following: Following,
  { kept, conversation }: { readonly kept: FollowedIn; readonly conversation: Conversation },
  told: Told,
): Promise<boolean> {
  const { store } = following;
  if (!(await stillFollowed(store.harness, kept.id, told.run))) {
    return false;
  }
  const capped = await following.capped(kept.owner, conversation);
  const carries = carriesOn(kept.quiet, capped) && (await following.canAnswer(conversation));
  const requestId = `followed:${told.run.kind}:${told.run.id}`;
  const note = followedNote(told, carries);
  const instruction = carries ? saidFor(kept, told.run) : undefined;
  const data: FollowedData = {
    line: told.line,
    carried: carries,
    ...(capped ? { capped } : {}),
    ...(instruction === undefined ? {} : { said: instruction }),
  };
  if (carries) {
    await following.beforeRun(kept.id);
    const entry = { kind: FOLLOWED_ENTRY, data };
    await conversation.submit(
      { type: "input", content: note, whenBusy: "steer", requestId, entry },
      context,
    );
  } else {
    const said = { role: "user" as const, content: note, timestamp: store.now().getTime() };
    const entry = { kind: FOLLOWED_ENTRY, model: [said], data };
    await conversation.submit({ type: "write", entry, requestId }, context);
  }
  const at = { id: kept.id, owner: kept.owner, at: store.now().toISOString() };
  await store.harness.commit(async (tx) => {
    if ((await ended(tx, { id: kept.id, run: told.run, carries })) && carries) {
      await markUnrecorded(tx, at);
    }
  }, context);
  // Even a note without a model turn can close the last wait of a routine.
  await following.afterRun(kept.owner, kept.id, carries);
  return carries;
}

/** Reads one conversation's runs, and tells it of each that ended, one after another. */
async function followOne(following: Following, kept: FollowedIn): Promise<void> {
  const { store } = following;
  const conversation = await findConversation(store, kept.owner, kept.id);
  if (conversation === undefined) {
    // Deleted: its runs go on, and no one is told.
    await store.harness.commit(async (tx) => forgetFollowed(tx, kept.id), context);
    return;
  }
  const as = await ownerContext(following, kept.owner);
  if (as === undefined) {
    return;
  }
  let quiet = kept.quiet;
  for (const run of kept.runs) {
    const told = await whatToTell(following, run, as);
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
      timer = setTimeout(tick, following.every ?? FOLLOW_EVERY_MS);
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
