// Runs routine turns inside Pi Durable conversations (concept/routines.md).
import {
  CHAT_OFF,
  ifRefused,
  personKey,
  savedRoutineSkill,
  SKIPPED_AT,
  type ChatOffReason,
  type Context,
  type StoredRoutine,
  type RoutineRunner,
  type RoutineRunOptions,
  type RoutineWait,
  type Skill,
  type RoutineHeld,
  type RoutineNotStarted,
} from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  ConversationBusy,
  LiveDoc,
  ResetEntry,
  type Conversation,
  type ModelRef,
} from "@earendil-works/pi-durable";
import {
  createConversation,
  findConversation,
  infoFor,
  markUnread,
  ownConversation,
  touch,
  type Store,
} from "../conversations/conversations.ts";
import { resetQuestions } from "../conversations/questions-state.ts";
import { InfoDoc, SetRulesDoc } from "../conversations/docs.ts";
import { usageOf } from "../usage/conversation.ts";
import { ModelNotReady } from "../errors.ts";
import type { Runtime } from "../runtime.ts";
import { reachedLimit, whyStopped, type Spending } from "../usage/spending.ts";
import { routineLine, routineTurnPrompt } from "./routine-entry.ts";
import { ROUTINE_ENTRY } from "../conversations/routine-entry-data.ts";
import { lookAt, waitingOn } from "./settled.ts";
import { mayWrite } from "../conversations/access.ts";
import type { Floor } from "../conversations/floor.ts";
import type { TurnEnds } from "./turn-ends.ts";

const bgContext = BACKGROUND_CONTEXT;

export interface RoutineRunnerParts {
  readonly store: Store;
  readonly runtime: Runtime;
  readonly spending: Spending | undefined;
  /** Reads the AI settings again, so a new conversation runs on the current regular model. */
  readonly refresh: () => Promise<void>;
  /** The AI model the conversation's next turn runs on, or undefined when none can answer. */
  readonly nextModel: (conversation: Conversation) => Promise<ModelRef | undefined>;
  /** Why chat is off, or undefined while it is on. */
  readonly offReason: () => ChatOffReason | undefined;
  readonly beforeRun: (id: string) => Promise<void>;
  /** Starts a turn unless the agent works for someone else in the conversation. */
  readonly take: Floor["take"];
  readonly recordUsage: (conversation: Conversation, owner: string) => void;
  /** Says when a turn that something else started ends. */
  readonly turns: TurnEnds;
  readonly onError: (error: unknown) => void;
  readonly closed: () => boolean;
}

async function resolveOwnerContext(runtime: Runtime, owner: string): Promise<Context | undefined> {
  return runtime.backend.personContext(owner).catch(ifRefused(undefined, "forbidden"));
}

async function resolveTargetConversation(
  store: Store,
  routine: StoredRoutine,
): Promise<Conversation | undefined> {
  if (routine.conversation !== null) {
    return findConversation(store, routine.owner, routine.conversation);
  }
  const created = await createConversation(store, routine.owner, { title: routine.name });
  return ownConversation(store, routine.owner, created.id);
}

/** What every routine entry keeps about its run, whether or not it ran. */
function entryData(
  routine: StoredRoutine,
  timezone: string,
  { requestId, at }: Pick<RoutineRunOptions, "requestId" | "at">,
) {
  return {
    routineId: routine.id,
    routineName: routine.name,
    by: personKey(routine.owner),
    kind: routine.kind,
    requestId,
    at: at.toISOString(),
    line: routineLine(routine, timezone, at),
  };
}

interface UnrunDetails {
  readonly routine: StoredRoutine;
  readonly timezone: string;
  readonly requestId: string;
  readonly at: Date;
  readonly did: "skipped" | "could not run" | "paused";
  /** What the line in the conversation says of the routine. Left out, that it is paused. */
  readonly stopped?: "skipped" | "didn't run";
  readonly reason: string;
  readonly displayOnly?: boolean;
}

async function writeUnrunNote(
  store: Store,
  conversation: Conversation,
  details: UnrunDetails,
): Promise<void> {
  const {
    routine,
    timezone,
    requestId,
    at,
    did,
    reason,
    displayOnly,
    stopped = "paused",
  } = details;
  const content = `<dipper-note>\nDipper ${did} the scheduled routine "${routine.name}": ${reason}\n</dipper-note>`;
  const said = { role: "user" as const, content, timestamp: at.getTime() };
  const data = entryData(routine, timezone, details);
  const entry = {
    kind: ROUTINE_ENTRY,
    ...(displayOnly === true ? {} : { model: [said] }),
    data: { ...data, line: `${data.line} — ${stopped}: ${reason}`, ran: false },
  };
  await conversation.submit({ type: "write", entry, requestId }, bgContext);
  await markUnread(store, conversation.id);
}

async function resolveSkill(
  as: Context,
  routine: StoredRoutine,
): Promise<
  | { readonly ok: true; readonly skill: Skill | undefined }
  | { readonly ok: false; readonly error: string }
> {
  if (routine.skill === null) {
    return { ok: true, skill: undefined };
  }
  const skill = await savedRoutineSkill(as, routine.skill);
  return skill === undefined
    ? { ok: false, error: `The skill ${routine.skill} is no longer available.` }
    : { ok: true, skill };
}

type ReadyState =
  | { readonly state: "ready" }
  | { readonly state: "duplicate" }
  | { readonly state: "waiting"; readonly reason: RoutineWait };

async function checkConversationReady(
  conversation: Conversation,
  id: string,
  requestId: string,
  recurring: boolean,
): Promise<ReadyState> {
  return conversation.commit(async (tx) => {
    if ((await tx.submissionByRequest(conversation.id, requestId)) !== undefined) {
      return { state: "duplicate" };
    }
    if (!recurring) {
      return { state: "ready" };
    }
    const reason = await waitingOn(tx, conversation.id, id);
    return reason === undefined ? { state: "ready" } : { state: "waiting", reason };
  }, bgContext);
}

interface PreparedRun {
  readonly as: Context;
  readonly conversation: Conversation;
  readonly skill: Skill | undefined;
  readonly duplicate: boolean;
}

/** What a routine comes to while chat is off, or undefined while it is on. */
function heldWhileOff(
  { offReason }: RoutineRunnerParts,
  conversation: string | null,
): RoutineHeld | undefined {
  const off = offReason();
  return off === undefined ? undefined : { outcome: "held", conversation, error: CHAT_OFF[off] };
}

async function checkRunAvailability(
  parts: RoutineRunnerParts,
  routine: StoredRoutine,
  options: RoutineRunOptions,
  target: {
    readonly as: Context;
    readonly conversation: Conversation;
    readonly skill: Skill | undefined;
  },
): Promise<PreparedRun | RoutineNotStarted | RoutineHeld> {
  const { as, conversation, skill } = target;
  const id = String(conversation.id);
  const ready = await checkConversationReady(
    conversation,
    id,
    options.requestId,
    routine.kind === "recurring",
  );
  if (ready.state === "waiting") {
    return { outcome: "skipped", conversation: id, reason: ready.reason };
  }
  if (ready.state === "duplicate") {
    return { as, conversation, skill, duplicate: true };
  }
  const model = await parts.nextModel(conversation);
  const held = heldWhileOff(parts, id);
  if (held !== undefined) {
    return held;
  }
  const { requestId, at } = options;
  const run = { routine, timezone: as.timezone, requestId, at };
  const reached = await reachedLimit(parts.spending, routine.owner, model);
  if (reached !== undefined) {
    const error = await whyStopped(parts.spending, routine.owner, reached);
    await writeUnrunNote(parts.store, conversation, {
      ...run,
      did: "skipped",
      stopped: "skipped",
      reason: error,
    });
    return {
      outcome: "skipped",
      conversation: id,
      reason: SKIPPED_AT[reached],
      error,
    };
  }
  if (model === undefined) {
    const error = new ModelNotReady().message;
    await writeUnrunNote(parts.store, conversation, {
      ...run,
      did: "could not run",
      stopped: "didn't run",
      reason: error,
    });
    return { outcome: "failed", conversation: id, error, fatal: false };
  }
  return { as, conversation, skill, duplicate: false };
}

async function prepareRun(
  parts: RoutineRunnerParts,
  routine: StoredRoutine,
  options: RoutineRunOptions,
): Promise<PreparedRun | RoutineNotStarted | RoutineHeld> {
  const as = await resolveOwnerContext(parts.runtime, routine.owner);
  if (as === undefined) {
    return {
      outcome: "failed",
      conversation: routine.conversation,
      error: "Its owner is no longer listed in access.yaml.",
      fatal: true,
    };
  }
  await parts.refresh();
  const held = heldWhileOff(parts, routine.conversation);
  if (held !== undefined) {
    return held;
  }
  const conversation = await resolveTargetConversation(parts.store, routine);
  if (conversation === undefined) {
    return {
      outcome: "failed",
      conversation: routine.conversation,
      error: "Its conversation was deleted.",
      fatal: true,
    };
  }
  const info = await infoFor(parts.store, String(conversation.id));
  if (!(await mayWrite(parts.store.workspace, info, routine.owner))) {
    return {
      outcome: "failed",
      conversation: routine.conversation,
      error: "Its owner can no longer write in its conversation.",
      fatal: true,
    };
  }
  const skillResult = await resolveSkill(as, routine);
  if (!skillResult.ok) {
    await writeUnrunNote(parts.store, conversation, {
      routine,
      timezone: as.timezone,
      requestId: options.requestId,
      at: options.at,
      did: "could not run",
      reason: skillResult.error,
    });
    return {
      outcome: "failed",
      conversation: String(conversation.id),
      error: skillResult.error,
      fatal: true,
    };
  }
  return checkRunAvailability(parts, routine, options, {
    as,
    conversation,
    skill: skillResult.skill,
  });
}

async function prepareConversationTurn(
  parts: RoutineRunnerParts,
  {
    conversation,
    routine,
    options,
  }: {
    readonly conversation: Conversation;
    readonly routine: StoredRoutine;
    readonly options: RoutineRunOptions;
  },
): Promise<void> {
  await parts.beforeRun(String(conversation.id));
  if (routine.kind === "recurring") {
    await conversation.submit(
      {
        type: "write",
        entry: { kind: ResetEntry.kind, head: "self" },
        requestId: `${options.requestId}:reset`,
      },
      bgContext,
    );
  }
  await conversation.commit(async (tx) => {
    const info = await tx.doc(InfoDoc, conversation.id);
    info.routine = {
      id: routine.id,
      fromMessage: routine.kind === "one_off" && info.routine?.fromMessage === true,
    };
    if (routine.kind === "recurring") {
      (await tx.doc(SetRulesDoc, conversation.id)).delivered = {};
      await resetQuestions(tx, conversation.id);
    }
    await touch(tx, {
      id: conversation.id,
      person: personKey(routine.owner),
      scheduledAt: options.at,
    });
  }, bgContext);
}

async function submitRoutineInput(
  prepared: PreparedRun,
  routine: StoredRoutine,
  options: RoutineRunOptions,
  beforeCost: number,
): Promise<boolean> {
  const { as, conversation, skill } = prepared;
  try {
    await conversation.submit(
      {
        type: "input",
        content: routineTurnPrompt(routine, skill, options),
        whenBusy: routine.kind === "recurring" ? "reject" : "followUp",
        requestId: options.requestId,
        entry: {
          kind: ROUTINE_ENTRY,
          data: {
            ...entryData(routine, as.timezone, options),
            ran: true,
            manual: options.manual === true,
            beforeCost,
            ...(routine.kind === "one_off" && routine.prompt !== null
              ? { prompt: routine.prompt }
              : {}),
          },
        },
      },
      bgContext,
    );
    return true;
  } catch (error) {
    if (error instanceof ConversationBusy) {
      return false;
    }
    throw error;
  }
}

async function postPauseNote(
  parts: RoutineRunnerParts,
  routine: StoredRoutine,
  note: { readonly at: Date; readonly requestId: string; readonly reason: string },
): Promise<void> {
  if (routine.conversation === null) {
    return;
  }
  const conversation = await findConversation(parts.store, routine.owner, routine.conversation);
  if (conversation === undefined) {
    return;
  }
  const as = await resolveOwnerContext(parts.runtime, routine.owner);
  const timezone = as?.timezone ?? "UTC";
  const live = await parts.store.harness.snapshot(LiveDoc, conversation.id, bgContext);
  await writeUnrunNote(parts.store, conversation, {
    routine,
    timezone,
    ...note,
    did: "paused",
    displayOnly: live?.run !== undefined,
  });
}

/** Resolves once the turn going on in a conversation ends, or the next one there does. */
async function turnEndsIn({ store, turns }: RoutineRunnerParts, id: string): Promise<void> {
  const known = store.ids.get(id);
  if (known !== undefined) {
    const conversation = await store.harness.conversation(known, bgContext);
    const live = await store.harness.snapshot(LiveDoc, known, bgContext);
    if (conversation !== undefined && live?.run !== undefined) {
      return conversation.waitForIdle(bgContext);
    }
  }
  return turns.next(id);
}

/** Starts the routine's turn, or says why it didn't. */
async function startTurn(
  parts: RoutineRunnerParts,
  prepared: PreparedRun,
  run: {
    readonly routine: StoredRoutine;
    readonly options: RoutineRunOptions;
    readonly beforeCost: number;
  },
): Promise<RoutineNotStarted | RoutineHeld | undefined> {
  const { conversation } = prepared;
  const { routine, options, beforeCost } = run;
  const id = String(conversation.id);
  const turn = { sent: false };
  try {
    const free = await parts.take(conversation, personKey(routine.owner), async () => {
      await prepareConversationTurn(parts, { conversation, routine, options });
      turn.sent = await submitRoutineInput(prepared, routine, options, beforeCost);
    });
    // A follow-up is due once, so it waits. A recurring routine has its next time.
    if (!free && routine.kind === "one_off") {
      return { outcome: "held", conversation: id, error: "Dipper is answering someone else." };
    }
  } catch (error) {
    // Chat went off since prepareRun looked.
    const held = heldWhileOff(parts, id);
    if (error instanceof ModelNotReady && held !== undefined) {
      return held;
    }
    throw error;
  }
  return turn.sent ? undefined : { outcome: "skipped", conversation: id, reason: "busy" };
}

/** Creates the RoutineRunner port backed by Pi Durable conversations. */
export function createRoutineRunner(parts: RoutineRunnerParts): RoutineRunner {
  const { store, recordUsage } = parts;
  return {
    createConversation: async (owner, title) => {
      await parts.refresh();
      return (await createConversation(store, owner, { title })).id;
    },
    hasConversation: async (owner, conversationId) =>
      (await findConversation(store, owner, conversationId)) !== undefined,
    postNote: async (routine, note) => postPauseNote(parts, routine, note),
    off: async () => {
      await parts.refresh();
      return heldWhileOff(parts, null)?.error;
    },
    look: async (routine, started) => {
      const conversation = await findConversation(store, routine.owner, started.conversation);
      if (conversation === undefined) {
        return {
          ...{ outcome: "failed", summary: null, error: "Its conversation was deleted." },
          ...{ conversation: started.conversation, costUsd: 0 },
        };
      }
      return lookAt(store, { conversation, routine, started });
    },
    turnEnds: async (id) => turnEndsIn(parts, id),
    start: async (routine, options) => {
      const prepared = await prepareRun(parts, routine, options);
      if ("outcome" in prepared) {
        return prepared;
      }
      const { as, conversation, duplicate } = prepared;
      const id = String(conversation.id);
      const beforeCost = duplicate
        ? undefined
        : (await usageOf(store.harness, conversation.id)).costUsd;
      if (beforeCost !== undefined) {
        const stopped = await startTurn(parts, prepared, { routine, options, beforeCost });
        if (stopped !== undefined) {
          return stopped;
        }
        recordUsage(conversation, routine.owner);
      }
      const { delivery, updatedAt } = routine;
      const turn = {
        beforeCost: beforeCost ?? null,
        ...{ timezone: as.timezone, delivery, updatedAt },
      };
      return { conversation: id, turn };
    },
  };
}
