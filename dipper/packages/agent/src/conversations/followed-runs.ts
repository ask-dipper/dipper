// The runs the in-app agent starts, kept with their conversation so Dipper follows them
// (concept/data-stack.md#runs, "Followed runs"): a command marked `starts: "run"` that worked adds
// the runs its result names, each with where the person's instruction for the turn that started it
// is, and a message from the person sets the count of turns Dipper started back to nothing
// (concept/chat.md#a-followed-run).
import {
  commandDefinition,
  personKey,
  startedRuns,
  type Context,
  type Envelope,
  type Followed,
} from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Harness, Tx } from "@earendil-works/pi-durable";
import { FOLLOWED, FollowedDoc, without } from "./docs.ts";
import { instructionIdFor } from "./turn-instruction.ts";

const context = BACKGROUND_CONTEXT;

/** Turns Dipper starts in a row, with no message from the person, before it only adds the line. */
const QUIET_TURNS = 5;

/** A command call as the agent ran it, and what came back. */
export interface Ran {
  readonly name: string;
  readonly input: unknown;
  readonly as: Pick<Context, "person" | "origin">;
  readonly envelope: Envelope;
  /**
   * Whether the person allowed it on a card. Their last word is then that answer, not a message
   * they typed, so a run it starts carries no instruction of theirs.
   */
  readonly answered?: boolean | undefined;
}

/** How a run is named among those a conversation follows, such as "run:abc". */
const runKey = (run: Followed): string => `${run.kind}:${run.id}`;

/** The runs' instructions as kept, with these runs' added, left out when there are none. */
function withSaid(
  kept: Readonly<Record<string, number>> | undefined,
  runs: readonly Followed[],
  said: number | undefined,
): { said?: Record<string, number> } {
  const saids = { ...kept };
  if (said !== undefined) {
    for (const run of runs) {
      saids[runKey(run)] = said;
    }
  }
  return Object.keys(saids).length === 0 ? {} : { said: saids };
}

/**
 * Keeps the runs a call started for the conversation it came from, so Dipper follows them, with
 * where the person's instruction for the turn is. A call from anywhere but a conversation, or one
 * that started nothing, keeps nothing.
 */
export async function keepStarted(harness: Harness, ran: Ran): Promise<void> {
  const conversation = ran.as.origin?.conversation;
  if (
    !ran.envelope.ok ||
    conversation === undefined ||
    commandDefinition(ran.name)?.starts !== "run"
  ) {
    return;
  }
  const runs = startedRuns(ran.input, ran.envelope.result);
  if (runs.length === 0) {
    return;
  }
  const starter = personKey(ran.as.person.email);
  const said = ran.answered === true ? undefined : await instructionIdFor(harness, conversation);
  await harness.commit(async (tx) => {
    const doc = await tx.doc(FollowedDoc, FOLLOWED, null);
    const kept = doc.conversations[conversation];
    doc.conversations[conversation] = {
      owner: kept?.owner ?? starter,
      runs: [...(kept?.runs ?? []), ...runs],
      quiet: kept?.quiet ?? 0,
      by: { ...kept?.by, ...Object.fromEntries(runs.map((run) => [runKey(run), starter])) },
      ...withSaid(kept?.said, runs, said),
    };
  }, context);
}

/** Starts the count of turns Dipper started again, in the commit of the person's message. */
export async function heardFrom(tx: Tx, id: string): Promise<void> {
  const doc = await tx.doc(FollowedDoc, FOLLOWED, null);
  const kept = doc.conversations[id];
  if (kept !== undefined && kept.quiet > 0) {
    kept.quiet = 0;
  }
}

/** Stops following the conversation's runs, as when it is deleted. The runs go on. */
export async function forgetFollowed(tx: Tx, id: string): Promise<void> {
  const doc = await tx.doc(FollowedDoc, FOLLOWED, null);
  if (doc.conversations[id] !== undefined) {
    doc.conversations = without(doc.conversations, id);
  }
}

/** Stops following what one person started there, once they are no longer in it. */
export async function forgetStarted(tx: Tx, id: string, person: string): Promise<void> {
  const doc = await tx.doc(FollowedDoc, FOLLOWED, null);
  const kept = doc.conversations[id];
  if (kept !== undefined) {
    const followed = { id, ...kept };
    kept.runs = kept.runs.filter((run) => starterOf(followed, run) !== person);
  }
}

/** A conversation's runs Dipper follows, with its owner and the turns it started in a row. */
export interface FollowedIn {
  readonly id: string;
  readonly owner: string;
  readonly runs: readonly Followed[];
  readonly quiet: number;
  /** By run, where the person's instruction for the turn that started it is. */
  readonly said?: Readonly<Record<string, number>>;
  /** By run, who started it. */
  readonly by?: Readonly<Record<string, string>>;
}

/** Who started the run. The owner, for one from before chats were shared. */
export const starterOf = (kept: FollowedIn, run: Followed): string =>
  kept.by?.[runKey(run)] ?? kept.owner;

/** Where the person's instruction for the turn that started the run is, if it had one. */
export const saidFor = (kept: FollowedIn, run: Followed): number | undefined =>
  kept.said?.[runKey(run)];

/** Every conversation with runs Dipper follows. */
export async function followedIn(harness: Harness): Promise<FollowedIn[]> {
  const doc = await harness.snapshot(FollowedDoc, FOLLOWED, context);
  return Object.entries(doc?.conversations ?? {}).flatMap(([id, kept]) =>
    kept.runs.length === 0 ? [] : [{ id, ...kept }],
  );
}

/** The runs Dipper follows for one conversation, none when it follows none. */
export async function followedFor(harness: Harness, id: string): Promise<readonly Followed[]> {
  const doc = await harness.snapshot(FollowedDoc, FOLLOWED, context);
  return doc?.conversations[id]?.runs ?? [];
}

const sameRun = (a: Followed, b: Followed): boolean => a.kind === b.kind && a.id === b.id;

/** Whether Dipper still follows the run for the conversation, which it doesn't once it's deleted. */
export async function stillFollowed(harness: Harness, id: string, run: Followed): Promise<boolean> {
  return (await followedFor(harness, id)).some((each) => sameRun(each, run));
}

/**
 * Stops following one run that ended, and counts the turn Dipper starts for it when it starts one.
 * False when the run wasn't followed any more, so nothing is told twice.
 */
export async function ended(
  tx: Tx,
  { id, run, carries }: { readonly id: string; readonly run: Followed; readonly carries: boolean },
): Promise<boolean> {
  const doc = await tx.doc(FollowedDoc, FOLLOWED, null);
  const kept = doc.conversations[id];
  if (kept?.runs.some((each) => sameRun(each, run)) !== true) {
    return false;
  }
  kept.runs = kept.runs.filter((each) => !sameRun(each, run));
  if (kept.said?.[runKey(run)] !== undefined) {
    kept.said = without(kept.said, runKey(run));
  }
  if (kept.by?.[runKey(run)] !== undefined) {
    kept.by = without(kept.by, runKey(run));
  }
  kept.quiet = carries ? kept.quiet + 1 : kept.quiet;
  return true;
}

/** Whether the agent carries on after a run ends, or Dipper only adds its line. */
export function carriesOn(quiet: number, capped: boolean): boolean {
  return !capped && quiet < QUIET_TURNS;
}
