// Runs routine turns inside Pi Durable conversations (concept/routines.md).
import {
  BUSY_SKIP_ERROR,
  ceilingMessage,
  CommandError,
  skillsFor,
  WAITING_FOLLOWED_ERROR,
  WAITING_QUESTION_ERROR,
  type Context,
  type Routine,
  type RoutineRunner,
  type RoutineRunOptions,
  type RoutineRunResult,
  type Skill,
  type StartedRoutineRun,
} from "@dipper/core";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  ConversationBusy,
  LiveDoc,
  ResetEntry,
  type Conversation,
  type Tx,
} from "@earendil-works/pi-durable";
import { droppedOnClose } from "../conversations/after-run.ts";
import {
  createConversation,
  findConversation,
  markUnread,
  personKey,
  touchScheduled,
  type Store,
} from "../conversations/conversations.ts";
import { FOLLOWED, FollowedDoc, QuestionsDoc, SetRulesDoc } from "../conversations/docs.ts";
import { usageOf } from "../usage/conversation.ts";
import { ownConversation } from "../conversations/messages.ts";
import { messageText } from "../conversations/shown.ts";
import type { Runtime } from "../runtime.ts";
import { overCeiling, type Spending } from "../usage/spending.ts";
import {
  quietRoutineLine,
  ROUTINE_OUTCOME_ENTRY,
  routineLine,
  routineTurnPrompt,
} from "./routine-entry.ts";
import { ROUTINE_ENTRY } from "./routine-entry-data.ts";
import { parseRoutineReply } from "./routine-summary.ts";

const bgContext = BACKGROUND_CONTEXT;

export interface RoutineRunnerParts {
  readonly store: Store;
  readonly runtime: Runtime;
  readonly spending: Spending;
  readonly beforeRun: (id: string) => Promise<void>;
  readonly recordUsage: (conversation: Conversation, owner: string) => void;
  readonly onError: (error: unknown) => void;
  readonly closed: () => boolean;
}

interface ImmediateFields {
  readonly status: "skipped" | "failed";
  readonly conversation: string | null;
  readonly error: string;
  readonly fatal: boolean;
  readonly skipKind?: "ceiling" | "busy";
}

function immediateResult({
  status,
  conversation,
  error,
  fatal,
  skipKind,
}: ImmediateFields): StartedRoutineRun {
  return {
    status,
    conversation,
    error,
    settled: Promise.resolve({
      outcome: status,
      conversation,
      summary: null,
      error,
      costUsd: null,
      ...(fatal ? { fatal: true } : {}),
      ...(skipKind === undefined ? {} : { skipKind }),
    }),
  };
}

async function resolveOwnerContext(runtime: Runtime, owner: string): Promise<Context | undefined> {
  try {
    return await runtime.contextOf(owner);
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
  const skill = (await skillsFor(as)).find(({ name }) => name === routine.skill);
  return skill === undefined
    ? { ok: false, error: `The skill ${routine.skill} is no longer available.` }
    : { ok: true, skill };
}

async function busyReason(
  tx: Tx,
  conversationId: Conversation["id"],
  id: string,
): Promise<string | undefined> {
  if ((await tx.doc(LiveDoc, conversationId)).run !== undefined) {
    return BUSY_SKIP_ERROR;
  }
  const questions = await tx.doc(QuestionsDoc, conversationId);
  if (questions.open.length > 0 || (questions.running?.length ?? 0) > 0) {
    return WAITING_QUESTION_ERROR;
  }
  const followed = await tx.doc(FollowedDoc, FOLLOWED, null);
  return (followed.conversations[id]?.runs.length ?? 0) > 0 ? WAITING_FOLLOWED_ERROR : undefined;
}

type ReadyState =
  | { readonly state: "ready" }
  | { readonly state: "duplicate" }
  | { readonly state: "busy"; readonly error: string };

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
    const busy = await busyReason(tx, conversation.id, id);
    return busy === undefined ? { state: "ready" } : { state: "busy", error: busy };
  }, bgContext);
}

async function lastAssistantMessage(conversation: Conversation) {
  const page = await conversation.entries({ order: "descending" }, 10, undefined, bgContext);
  for (const entry of page.items) {
    const msg = entry.model?.at(-1);
    if (msg !== undefined) {
      return msg;
    }
  }
  return undefined;
}

async function recordQuietOutcome(
  conversation: Conversation,
  routine: Routine,
  options: RoutineRunOptions,
  timezone: string,
): Promise<void> {
  await conversation.submit(
    {
      type: "write",
      entry: {
        kind: ROUTINE_OUTCOME_ENTRY,
        data: {
          routineId: routine.id,
          requestId: options.requestId,
          quiet: true,
          line: quietRoutineLine(timezone, options.at),
        },
      },
      requestId: `${options.requestId}:outcome`,
    },
    bgContext,
  );
}

interface SettledInput {
  readonly conversation: Conversation;
  readonly routine: Routine;
  readonly options: RoutineRunOptions;
  readonly timezone: string;
  readonly beforeCost: number | undefined;
}

async function applySettledOutcome(
  parts: RoutineRunnerParts,
  input: SettledInput,
  outcome: RoutineRunResult["outcome"],
): Promise<void> {
  if (input.beforeCost === undefined) {
    return;
  }
  if (outcome === "quiet") {
    await recordQuietOutcome(input.conversation, input.routine, input.options, input.timezone);
    return;
  }
  await markUnread(parts.store, input.conversation.id, true);
}

function assistantFailure(last: Awaited<ReturnType<typeof lastAssistantMessage>>): {
  readonly text: string;
  readonly error: string | null;
} {
  if (last?.role !== "assistant") {
    return { text: "", error: null };
  }
  const failed = last.stopReason === "error" || last.stopReason === "aborted";
  return {
    text: messageText(last.content),
    error: failed ? (last.errorMessage ?? "The AI model failed.") : null,
  };
}

async function classifySettled(parts: RoutineRunnerParts, input: SettledInput) {
  const { conversation, routine } = input;
  const { text, error } = assistantFailure(await lastAssistantMessage(conversation));
  if (error !== null) {
    return { outcome: "failed" as const, summary: null, error };
  }
  const questions = await parts.store.harness.snapshot(QuestionsDoc, conversation.id, bgContext);
  const hasOpenQuestions = (questions?.open.length ?? 0) > 0;
  const recurring = routine.kind === "recurring";
  const parsed = parseRoutineReply(text, {
    recurring,
    allowQuiet: recurring && routine.delivery === "quiet_when_unchanged" && !hasOpenQuestions,
  });
  return {
    outcome: parsed.quiet ? ("quiet" as const) : ("ran" as const),
    summary: parsed.summary,
    error: null,
  };
}

async function awaitSettled(
  parts: RoutineRunnerParts,
  input: SettledInput,
): Promise<RoutineRunResult> {
  const { conversation, options, beforeCost } = input;
  await conversation.waitForIdle(bgContext);
  const { outcome, summary, error } = await classifySettled(parts, input);
  await applySettledOutcome(parts, input, outcome);
  const afterCost = (await usageOf(parts.store.harness, conversation.id)).costUsd;
  const result: RoutineRunResult = {
    outcome,
    conversation: String(conversation.id),
    summary,
    error,
    costUsd: beforeCost === undefined ? 0 : Math.max(0, afterCost - beforeCost),
  };
  if (options.onSettled !== undefined) {
    await options.onSettled(result);
  }
  return result;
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
): Promise<PreparedRun | StartedRoutineRun> {
  const { as, conversation, skill } = target;
  const id = String(conversation.id);
  const ready = await checkConversationReady(
    conversation,
    id,
    options.requestId,
    routine.kind === "recurring",
  );
  if (ready.state === "busy") {
    return immediateResult({
      status: "skipped",
      conversation: id,
      error: ready.error,
      fatal: false,
      skipKind: "busy",
    });
  }
  if (ready.state === "duplicate") {
    return { as, conversation, skill, duplicate: true };
  }
  if (await overCeiling(parts.spending, routine.owner)) {
    const error = ceilingMessage();
    await writeUnrunNote(parts.store, conversation, {
      routine,
      timezone: as.timezone,
      requestId: options.requestId,
      at: options.at,
      lineSuffix: `skipped: ${error}`,
      note: `<dipper-note>\nDipper skipped the scheduled routine "${routine.name}": ${error}\n</dipper-note>`,
    });
    return immediateResult({
      status: "skipped",
      conversation: id,
      error,
      fatal: false,
      skipKind: "ceiling",
    });
  }
  return { as, conversation, skill, duplicate: false };
}

async function prepareRun(
  parts: RoutineRunnerParts,
  routine: Routine,
  options: RoutineRunOptions,
): Promise<PreparedRun | StartedRoutineRun> {
  const as = await resolveOwnerContext(parts.runtime, routine.owner);
  if (as === undefined) {
    return immediateResult({
      status: "failed",
      conversation: routine.conversation,
      error: "Its owner is no longer listed in access.yaml.",
      fatal: true,
    });
  }
  const conversation = await resolveTargetConversation(parts.store, routine);
  if (conversation === undefined) {
    return immediateResult({
      status: "failed",
      conversation: routine.conversation,
      error: "Its conversation was deleted.",
      fatal: true,
    });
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
    return immediateResult({
      status: "failed",
      conversation: String(conversation.id),
      error: skillResult.error,
      fatal: true,
    });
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
      (await tx.doc(QuestionsDoc, conversation.id)).hosts = [];
    }
    await touchScheduled(tx, parts.store, {
      id: conversation.id,
      owner: personKey(routine.owner),
      at: options.at.toISOString(),
    });
  }, bgContext);
}

async function submitRoutineInput(
  prepared: PreparedRun,
  routine: Routine,
  options: RoutineRunOptions,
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

function trackSettled(settled: Promise<RoutineRunResult>, parts: RoutineRunnerParts): void {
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
    createConversation: async (owner, title) =>
      (await createConversation(store, owner, { title })).id,
    hasConversation: async (owner, conversationId) =>
      (await findConversation(store, owner, conversationId)) !== undefined,
    postNote: async (routine, note) => postPauseNote(parts, routine, note),
    start: async (routine, options) => {
      const prepared = await prepareRun(parts, routine, options);
      if ("status" in prepared) {
        return prepared;
      }
      const { as, conversation, duplicate } = prepared;
      const id = String(conversation.id);
      const beforeCost = duplicate
        ? undefined
        : (await usageOf(store.harness, conversation.id)).costUsd;
      if (!duplicate) {
        await prepareConversationTurn(parts, { conversation, routine, options });
        if (!(await submitRoutineInput(prepared, routine, options))) {
          return immediateResult({
            status: "skipped",
            conversation: id,
            error: BUSY_SKIP_ERROR,
            fatal: false,
            skipKind: "busy",
          });
        }
        recordUsage(conversation, routine.owner);
      }
      const settled = awaitSettled(parts, {
        conversation,
        routine,
        options,
        timezone: as.timezone,
        beforeCost,
      });
      if (options.onSettled !== undefined) {
        trackSettled(settled, parts);
      }
      return { status: "started", conversation: id, settled };
    },
  };
}
