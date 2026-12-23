// Runs routine turns inside Pi Durable conversations (concept/routines.md).
import {
  CommandError,
  savedRoutineSkill,
  SKIPPED_AT,
  type Context,
  type Routine,
  type RoutineRunner,
  type RoutineRunOptions,
  type RoutineTurnResult,
  type RoutineWait,
  type Skill,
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
import { droppedOnClose } from "../conversations/after-run.ts";
import {
  createConversation,
  findConversation,
  markUnread,
  ownConversation,
  personKey,
  touch,
  type Store,
} from "../conversations/conversations.ts";
import { resetQuestions } from "../conversations/questions-state.ts";
import { SetRulesDoc } from "../conversations/docs.ts";
import { usageOf } from "../usage/conversation.ts";
import { ModelNotReady } from "../errors.ts";
import type { Runtime } from "../runtime.ts";
import { reachedLimit, whyStopped, type Spending } from "../usage/spending.ts";
import { routineLine, routineTurnPrompt } from "./routine-entry.ts";
import { ROUTINE_ENTRY } from "./routine-entry-data.ts";
import { awaitSettled, waitingOn } from "./settled.ts";

const bgContext = BACKGROUND_CONTEXT;

export interface RoutineRunnerParts {
  readonly store: Store;
  readonly runtime: Runtime;
  readonly spending: Spending | undefined;
  /** Reads the AI settings again, so a new conversation runs on the current regular model. */
  readonly refresh: () => Promise<void>;
  /** The AI model the conversation's next turn runs on, or undefined when none can answer. */
  readonly nextModel: (conversation: Conversation) => Promise<ModelRef | undefined>;
  readonly beforeRun: (id: string) => Promise<void>;
  readonly recordUsage: (conversation: Conversation, owner: string) => void;
  readonly onError: (error: unknown) => void;
  readonly closed: () => boolean;
}

async function resolveOwnerContext(runtime: Runtime, owner: string): Promise<Context | undefined> {
  try {
    return await runtime.backend.routineContext?.(owner);
  } catch (error) {
    if (error instanceof CommandError && error.code === "forbidden") {
      return undefined;
    }
    throw error;
  }
}

async function resolveTargetConversation(
  store: Store,
  routine: Routine,
): Promise<Conversation | undefined> {
  if (routine.conversation !== null) {
    return findConversation(store, routine.owner, routine.conversation);
  }
  const created = await createConversation(store, routine.owner, { title: routine.name });
  return ownConversation(store, routine.owner, created.id);
}

interface UnrunDetails {
  readonly routine: Routine;
  readonly timezone: string;
  readonly requestId: string;
  readonly at: Date;
  readonly lineSuffix: string;
  readonly note: string;
  readonly displayOnly?: boolean;
}

async function writeUnrunNote(
  store: Store,
  conversation: Conversation,
  details: UnrunDetails,
): Promise<void> {
  const { routine, timezone, requestId, at, lineSuffix, note, displayOnly } = details;
  const line = `${routineLine(routine, timezone, at)} — ${lineSuffix}`;
  const said = { role: "user" as const, content: note, timestamp: at.getTime() };
  const entry = {
    kind: ROUTINE_ENTRY,
    ...(displayOnly === true ? {} : { model: [said] }),
    data: {
      routineId: routine.id,
      routineName: routine.name,
      kind: routine.kind,
      requestId,
      at: at.toISOString(),
      line,
      ran: false,
    },
  };
  await conversation.submit({ type: "write", entry, requestId }, bgContext);
  await markUnread(store, conversation.id, true);
}

async function resolveSkill(
  as: Context,
  routine: Routine,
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

async function checkRunAvailability(
  parts: RoutineRunnerParts,
  routine: Routine,
  options: RoutineRunOptions,
  target: {
    readonly as: Context;
    readonly conversation: Conversation;
    readonly skill: Skill | undefined;
  },
): Promise<PreparedRun | RoutineNotStarted> {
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
  const reached = await reachedLimit(parts.spending, routine.owner, model);
  if (reached !== undefined) {
    const error = await whyStopped(parts.spending, routine.owner, reached);
    await writeUnrunNote(parts.store, conversation, {
      routine,
      timezone: as.timezone,
      requestId: options.requestId,
      at: options.at,
      lineSuffix: `skipped: ${error}`,
      note: `<dipper-note>\nDipper skipped the scheduled routine "${routine.name}": ${error}\n</dipper-note>`,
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
      routine,
      timezone: as.timezone,
      requestId: options.requestId,
      at: options.at,
      lineSuffix: `didn't run: ${error}`,
      note: `<dipper-note>\nDipper could not run the scheduled routine "${routine.name}": ${error}\n</dipper-note>`,
    });
    return { outcome: "failed", conversation: id, error, fatal: false };
  }
  return { as, conversation, skill, duplicate: false };
}

async function prepareRun(
  parts: RoutineRunnerParts,
  routine: Routine,
  options: RoutineRunOptions,
): Promise<PreparedRun | RoutineNotStarted> {
  const as = await resolveOwnerContext(parts.runtime, routine.owner);
  if (as === undefined) {
    return {
      outcome: "failed",
      conversation: routine.conversation,
      error:
        parts.runtime.backend.routineContext === undefined
          ? "This chat cannot run routines."
          : "Its owner is no longer listed in access.yaml.",
      fatal: true,
    };
  }
  await parts.refresh();
  const conversation = await resolveTargetConversation(parts.store, routine);
  if (conversation === undefined) {
    return {
      outcome: "failed",
      conversation: routine.conversation,
      error: "Its conversation was deleted.",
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
      lineSuffix: `paused: ${skillResult.error}`,
      note: `<dipper-note>\nDipper could not run the scheduled routine "${routine.name}": ${skillResult.error}\n</dipper-note>`,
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
    readonly routine: Routine;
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
    if (routine.kind === "recurring") {
      (await tx.doc(SetRulesDoc, conversation.id)).delivered = {};
      await resetQuestions(tx, conversation.id);
    }
    await touch(tx, {
      id: conversation.id,
      owner: personKey(routine.owner),
      scheduledAt: options.at,
    });
  }, bgContext);
}

async function submitRoutineInput(
  prepared: PreparedRun,
  routine: Routine,
  options: RoutineRunOptions,
  beforeCost: number,
): Promise<boolean> {
  const { as, conversation, skill } = prepared;
  try {
    await conversation.submit(
      {
        type: "input",
        content: routineTurnPrompt(routine, skill, { previousRun: options.previousRun }),
        whenBusy: routine.kind === "recurring" ? "reject" : "steer",
        requestId: options.requestId,
        entry: {
          kind: ROUTINE_ENTRY,
          data: {
            routineId: routine.id,
            routineName: routine.name,
            kind: routine.kind,
            requestId: options.requestId,
            at: options.at.toISOString(),
            line: routineLine(routine, as.timezone, options.at),
            ran: true,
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
  routine: Routine,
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
    requestId: note.requestId,
    at: note.at,
    lineSuffix: `paused: ${note.reason}`,
    note: `<dipper-note>\nDipper paused the scheduled routine "${routine.name}": ${note.reason}\n</dipper-note>`,
    displayOnly: live?.run !== undefined,
  });
}

function trackSettled(settled: Promise<RoutineTurnResult>, parts: RoutineRunnerParts): void {
  settled.catch((error: unknown) => {
    if (!droppedOnClose(error, parts.closed())) {
      parts.onError(error);
    }
  });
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
        await prepareConversationTurn(parts, { conversation, routine, options });
        if (!(await submitRoutineInput(prepared, routine, options, beforeCost))) {
          return { outcome: "skipped", conversation: id, reason: "busy" };
        }
        recordUsage(conversation, routine.owner);
      }
      const settled = awaitSettled(store, {
        conversation,
        routine,
        options,
        timezone: as.timezone,
        beforeCost,
      });
      if (options.onSettled !== undefined) {
        trackSettled(settled, parts);
      }
      return { conversation: id, settled };
    },
  };
}
