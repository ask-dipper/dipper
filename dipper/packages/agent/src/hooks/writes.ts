// The agent asks the person before a write that takes effect straight away, before an external
// command, and once after a code run that lists changes under asks (concept/commands.md,
// concept/sandbox.md). The hook only refuses and asks: the call runs only through the person's
// "Allow" answer, never through anything the AI model calls. Dipper then runs the exact call(s)
// kept with the question as the person, once, and reports the result (hooks/allowed.ts, conversations/write-answer.ts).
import { BACKGROUND_CONTEXT, type Context as PiContext } from "@earendil-works/chord/context";
import type {
  ConversationId,
  HookApi,
  ToolExecutionResult,
  ToolHookCall,
} from "@earendil-works/pi-durable";
import {
  APPLY,
  CommandError,
  asksFirst,
  canonical,
  grantMatches,
  mayCall,
  personKey,
  unflaggedWarning,
  unreadVersion,
  worthExplaining,
  type Command,
  type StoredRoutine,
  type RunAsk,
  fieldsOf,
  type CommandCall,
} from "@dipper/core";
import { Value } from "typebox/value";
import { noteCard } from "../note-cards.ts";
import type { Question } from "../browser.ts";
import { textBlocks, withText } from "../content/blocks.ts";
import { labeledOutput } from "../content/result-label.ts";
import { turnEntry } from "../conversations/activity.ts";
import { keepStarted } from "../conversations/followed-runs.ts";
import { whatOf } from "../conversations/write-answer.ts";
import { openQuestions, summarizeQuestion } from "../conversations/questions-state.ts";
import type { OpenSet } from "../conversations/docs.ts";
import { runAs } from "../command-runtime/run-as.ts";
import { CODE_ASKS, type CommandResult } from "../command-runtime/run.ts";
import { detailsOf } from "./approval.ts";
import { checkSetRules } from "./set-rules.ts";
import { batchProblem, chatWrite, selectionProblem } from "./write-checks.ts";
import { grantOffer, recurringRoutineFor, withGrantOption } from "../routines/routine-grants.ts";
import {
  senderContext,
  turnSender,
  type AgentContext,
  type McpCallFirst,
  type Runtime,
  type WritePreview,
} from "../runtime.ts";
import { CODE_RUN, inputOf, sourceOf } from "../content/command-names.ts";
import { inAuto, runsUnasked } from "./auto-allow.ts";
import { routineCreateQuestion, runQuestion, togetherQuestion, writeQuestion } from "./wordings.ts";
import { ranTogether } from "../tools/run-together.ts";

interface Write {
  readonly command: Command;
  readonly input: unknown;
  readonly as: AgentContext;
}

/**
 * The command a call runs, with its input, when the call is a write or external command the
 * person may run.
 */
async function writeOf(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<Write | undefined> {
  const command = chatWrite(sourceOf(call));
  if (command === undefined) {
    return undefined;
  }
  const input = inputOf(call) ?? {};
  // A call that can't run, for who the person is or a wrong input, is refused as it is, unasked.
  if (!Value.Check(command.input, input)) {
    return undefined;
  }
  const as = await senderContext(runtime, api, api.conversationId, context);
  return mayCall(as.person, command) ? { command, input, as } : undefined;
}

/** A message may start a read. Its sender cannot exercise the owner's grants. */
async function triggered({ command, input, as }: Write): Promise<McpCallFirst> {
  // Scripts in this run have a read-only sandbox, including for draft commands.
  if (command.name === CODE_RUN) {
    return "run";
  }
  if (command.name === "mcp.call") {
    const first = await as.mcpCallFirst?.(input);
    if (typeof first === "object") {
      return first;
    }
  }
  return "ask";
}

/** What happens before the call. A tool or a function may be set to run without asking. */
async function firstFor({ command, input, as }: Write): Promise<McpCallFirst> {
  if (as.origin?.fromMessage === true) {
    return triggered({ command, input, as });
  }
  if (!asksFirst(command, input)) {
    return "run";
  }
  if (command.name === APPLY) {
    return (await as.runsAllowed?.(input)) === true ? "run" : "ask";
  }
  return command.name === "mcp.call" ? ((await as.mcpCallFirst?.(input)) ?? "ask") : "ask";
}

/** The call as it is kept until the person answers, with where a call to an MCP server goes. */
async function keptCall(as: AgentContext, { command, input }: RunAsk): Promise<CommandCall> {
  const addressed =
    command === "inbox.request" && as.addressRequest ? await as.addressRequest(input) : input;
  const key = { command, input: canonical(addressed) };
  const server = command === "mcp.call" ? (await as.preview(command, input)).server : undefined;
  return server === undefined ? key : { ...key, server };
}

function isRecurringRoutineCreate(command: string, input: unknown): boolean {
  const fields = fieldsOf(input);
  // One that runs a task has no conversation to try it in, and one with a check may have nothing to do.
  return (
    command === "routine.create" &&
    fields.has("schedule") &&
    !fields.has("task") &&
    !fields.has("check")
  );
}

/** A write's question, with what the person's answer to it runs or saves. */
type WriteSpec = Pick<OpenSet, "call" | "calls" | "routineGrant" | "testRun"> & {
  readonly question: Question;
};

/** Writes that are never asked about blind, with what to say when there is nothing to show. */
const UNSHOWN = new Map([
  [
    "load.schedule.apply",
    "Run load.schedule.preview again. The version is out of date or the schedules could not be verified. Review the current proposal before asking again.",
  ],
  [
    "lineage.refresh.apply",
    "Run lineage.refresh.preview again. The version is out of date, or this rule can’t be saved here. Show the person the current preview before asking again.",
  ],
  ["note.publish", "No note you can read has that ID and revision, so there is nothing to ask."],
  ["note.supersede", "You can’t read both of those notes, so there is nothing to ask."],
  [
    "note.withdraw",
    "No published note you can read has that ID and revision, so there is nothing to ask.",
  ],
]);

function writeOpenSpec(
  key: CommandCall,
  input: unknown,
  shown: WritePreview,
  routine: StoredRoutine | undefined,
): WriteSpec | { block: string } {
  if (shown.refusal !== undefined) {
    return { block: shown.refusal };
  }
  const unshown = shown.summary === undefined ? UNSHOWN.get(key.command) : undefined;
  if (unshown !== undefined) {
    return { block: unshown };
  }
  if (isRecurringRoutineCreate(key.command, input)) {
    return { call: key, question: routineCreateQuestion(key.command, input), testRun: true };
  }
  const base = writeQuestion(
    key.command,
    key.command === "inbox.request" ? JSON.parse(key.input) : input,
    shown,
  );
  if (shown.noteEvidence !== undefined) {
    return { call: { ...key, noteEvidence: shown.noteEvidence }, question: base };
  }
  if (key.command === "feedback.file") {
    return shown.summary === undefined
      ? { block: "Use hosted Dipper chat with a configured private inbox to send feedback." }
      : { call: { ...key, feedback: shown.summary }, question: base };
  }
  const offer = grantOffer(routine, key.command, input);
  return offer === undefined
    ? { call: key, question: base }
    : { call: key, question: withGrantOption(base, offer), routineGrant: offer.grant };
}

/**
 * Refuses a write or external command that takes effect straight away, and asks the person. Their
 * Allow runs the call kept here, so the AI model never runs one itself. A write to a draft runs
 * unasked, as does an MCP tool set to, and so does one the person's own message asked for, outside a recurring routine
 * (hooks/auto-allow.ts).
 */
export async function checkWrite(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const write = await writeOf(runtime, call, api, context);
  try {
    const first = write === undefined ? "run" : await firstFor(write);
    if (write === undefined || first === "run") {
      return undefined;
    }
    return first === "ask" ? await askFirst(runtime, { call, write }, api, context) : first;
  } catch (error) {
    if (write?.command.name === "inbox.request" && error instanceof CommandError) {
      return { block: error.message };
    }
    throw error;
  }
}

async function permissionRoutine(as: AgentContext, conversation: ConversationId) {
  if (as.origin?.fromMessage === true) {
    return undefined;
  }
  return recurringRoutineFor(as, conversation);
}

/** The recurring routine making the call, and what it may hold standing permission for. */
interface Unattended {
  readonly routine: StoredRoutine | undefined;
  /** The routine, unless no permission of its may cover this very call. */
  readonly standing: StoredRoutine | undefined;
  /** Why not, for the question. */
  readonly warning: string | undefined;
}

async function unattendedOf(
  { command, input, as }: Write,
  conversation: ConversationId,
): Promise<Unattended> {
  const routine = await permissionRoutine(as, conversation);
  const warning =
    routine === undefined
      ? undefined
      : await unflaggedWarning({ command: command.name, input }, async (name, reads) =>
          runAs(name, reads, as),
        );
  return { routine, standing: warning === undefined ? routine : undefined, warning };
}

/** What the question would show. When that is still being worked out, the chat follows its run. */
async function previewed(
  runtime: Runtime,
  as: AgentContext,
  { command, input }: RunAsk,
  signal: AbortSignal | undefined,
): Promise<WritePreview> {
  const shown = await as.preview(command, input, "full", signal);
  if (shown.started !== undefined) {
    const envelope = { ok: true, result: shown.started } as const;
    await keepStarted(runtime.harness(), { name: "function.run", input, as, envelope });
  }
  return shown;
}

/** What the call does, with the warning before the rest. */
const warned = (shown: WritePreview, warning: string | undefined): WritePreview =>
  warning === undefined
    ? shown
    : { ...shown, summary: [warning, shown.summary].filter(Boolean).join(" ") };

/** Asks the person about the call, unless a routine's grant or the approval mode answers for them. */
async function askFirst(
  runtime: Runtime,
  { call, write }: { readonly call: ToolHookCall; readonly write: Write },
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const ask = { command: write.command.name, input: write.input };
  const sender = await turnSender(runtime, api, api.conversationId, context);
  const problem =
    unreadVersion(ask.command, ask.input) ?? (await selectionProblem([ask], api, sender, context));
  if (problem !== undefined) {
    return { block: problem };
  }
  const { routine, standing, warning } = await unattendedOf(write, api.conversationId);
  const key = await keptCall(write.as, ask);
  if (standing?.grants.some((g) => grantMatches(g, key.command, write.input)) === true) {
    return undefined;
  }
  const shown = warned(await previewed(runtime, write.as, ask, context.abortSignal), warning);
  const spec = writeOpenSpec(key, write.input, shown, standing);
  if ("block" in spec) {
    return spec;
  }
  const { question } = spec.question;
  const judged = { callId: call.id, command: write.command, input: write.input, question, shown };
  const guarded = write.as.origin?.fromMessage === true;
  if (!guarded && routine === undefined && (await runsUnasked(runtime, judged, api, context))) {
    return undefined;
  }
  const asking = { conversationId: api.conversationId, callId: call.id, as: write.as };
  await openWrite(runtime, asking, spec, context);
  return {
    block: `Dipper asked the person whether to run ${whatOf(key)}. End your turn now. If they allow it, Dipper runs it itself, and their answer arrives as their next message with the result. Don't run it again.`,
  };
}

/** The call that asks, whose ID names the open question. */
interface AskingCall {
  readonly conversationId: ConversationId;
  readonly callId: string;
}

/** A note has its own card. A function's yes can last, so Dipper's own words say what it means. */
const inOwnWords = (call: CommandCall | undefined): boolean =>
  call?.command === APPLY || noteCard(call?.command) !== undefined;

/**
 * Asks the person, then has a fast AI model sum up a long question for them. The question can be
 * answered the whole time: the summary only joins it when it is ready (concept/commands.md).
 */
async function openWrite(
  runtime: Runtime,
  { conversationId, callId, as }: AskingCall & { readonly as: AgentContext },
  { question, ...set }: WriteSpec,
  context: PiContext,
): Promise<void> {
  const id = `write-${callId}`;
  const conversation = await runtime.harness().conversation(conversationId, context);
  const said = conversation && (await turnEntry(conversation))?.id;
  const { effect = "", details = "", sends = "" } = question;
  const asked = { question: question.question, effect, details: detailsOf(details, sends) };
  const explain = !inOwnWords(set.call) && worthExplaining(asked) ? as.explain : undefined;
  await runtime.harness().commit(async (tx) => {
    await openQuestions(tx, conversationId, {
      ...set,
      id,
      by: personKey(as.person.email),
      ...(said !== undefined && { said }),
      kind: "write",
      questions: [explain === undefined ? question : { ...question, summary: null }],
    });
  }, context);
  if (explain === undefined) {
    return;
  }
  runtime.inBackground(async () => {
    let summary: string | undefined;
    try {
      summary = await explain(asked);
    } finally {
      // Without a summary, the place kept for it goes.
      await runtime.harness().commit(async (tx) => {
        await summarizeQuestion(tx, conversationId, { set: id, summary });
      }, BACKGROUND_CONTEXT);
    }
  });
}

/** Keeps the exact calls the person can allow, whether from a code run or a run_command batch. */
export async function keepBatch(
  runtime: Runtime,
  from: AskingCall,
  { asks, question }: { readonly asks: readonly RunAsk[]; readonly question: Question },
  context: PiContext,
): Promise<void> {
  const as = await senderContext(runtime, runtime.harness(), from.conversationId, context);
  const calls = await Promise.all(asks.map(async (ask) => keptCall(as, ask)));
  const { conversationId, callId } = from;
  await openWrite(runtime, { conversationId, callId, as }, { calls, question }, context);
}

/**
 * Runs the changes a script lists as a run_command batch would (tools/run-together.ts): unasked
 * only when each may and each is a clear yes. Undefined when the person is to be asked.
 */
async function ranScript(
  runtime: Runtime,
  call: ToolHookCall,
  { as, asks }: { readonly as: AgentContext; readonly asks: readonly RunAsk[] },
  api: HookApi,
  context: PiContext,
): Promise<ToolExecutionResult | undefined> {
  if (!(await inAuto(runtime, api, context))) {
    return undefined;
  }
  const together = await togetherQuestion(as, asks);
  if ("refused" in together) {
    return undefined;
  }
  const { question, changes } = together;
  const from = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
  const listed = { as, question: question.question, changes, asks };
  return ranTogether(runtime, listed, from, context);
}

/**
 * What the AI model reads of the changes a script lists: how each went when they ran unasked, or
 * that the person was asked. A recurring routine's always ask, even when it has a grant.
 */
async function askScript(
  runtime: Runtime,
  call: ToolHookCall,
  asks: readonly RunAsk[],
  api: HookApi,
  context: PiContext,
): Promise<string | ToolExecutionResult> {
  const rules = await checkSetRules(runtime, call, api, context, asks);
  if (rules !== undefined) {
    return `No changes listed under asks were queued for approval. ${rules.block}`;
  }
  const as = await senderContext(runtime, api, api.conversationId, context);
  const problem =
    batchProblem(as, asks) ??
    (await selectionProblem(asks, api, personKey(as.person.email), context));
  if (problem !== undefined) {
    return `No changes listed under asks were queued for approval. ${problem}`;
  }
  const asking = { conversationId: api.conversationId, callId: call.id };
  const [only] = asks;
  if (only !== undefined && asks.length === 1) {
    const key = await keptCall(as, only);
    const shown = await previewed(runtime, as, only, context.abortSignal);
    // A script can neither use nor create a standing grant.
    const spec = writeOpenSpec(key, only.input, shown, undefined);
    if ("block" in spec) {
      return spec.block;
    }
    const ran = await ranScript(runtime, call, { as, asks }, api, context);
    if (ran !== undefined) {
      return ran;
    }
    await openWrite(runtime, { ...asking, as }, spec, context);
  } else {
    const ran = await ranScript(runtime, call, { as, asks }, api, context);
    if (ran !== undefined) {
      return ran;
    }
    const question = await runQuestion(as, asks);
    if ("refused" in question) {
      return `No changes listed under asks were queued for approval. ${question.refused}`;
    }
    await keepBatch(runtime, asking, { asks, question }, context);
  }
  return "Dipper asked the person about the changes the script listed under asks. End your turn now. If they allow them, Dipper runs them itself and their answer arrives as their next message with each result. Don't run them yourself.";
}

export async function askBatch(
  runtime: Runtime,
  call: ToolHookCall,
  result: CommandResult,
  { api, context }: { readonly api: HookApi; readonly context: PiContext },
): Promise<ToolExecutionResult> {
  const { [CODE_ASKS]: asks, ...shown } = result;
  if (
    sourceOf(call) !== CODE_RUN ||
    shown.isError === true ||
    asks === undefined ||
    asks.length === 0
  ) {
    return shown;
  }
  const note = await askScript(runtime, call, asks, api, context);
  return typeof note === "string"
    ? withText(shown, note)
    : withText(shown, ...textBlocks(labeledOutput({ source: CODE_RUN }, note.output ?? [])));
}
