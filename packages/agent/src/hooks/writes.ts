// The agent asks the person before a write that takes effect straight away, before an external
// command, and once after a code run that lists changes under asks (concept/commands.md,
// concept/sandbox.md). The hook only refuses and asks: the call runs only through the person's
// "Allow" answer, never through anything the AI model calls. Dipper then runs the exact call(s)
// kept with the question as the person, once, and reports the result (hooks/allowed.ts, conversations/write-answer.ts).
import type { Context as PiContext } from "@earendil-works/chord/context";
import type {
  ConversationId,
  HookApi,
  ToolExecutionResult,
  ToolHookCall,
} from "@earendil-works/pi-durable";
import {
  asksFirst,
  canonical,
  grantMatches,
  grantTargetOf,
  mayRun,
  type Command,
  type Routine,
  type RoutineGrantTarget,
  type RunAsk,
} from "@dipper/core";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import { whatOf } from "../conversations/write-answer.ts";
import { openQuestions } from "../conversations/questions-state.ts";
import type { CommandCall, PendingGrant } from "../conversations/docs.ts";
import { CODE_ASKS, type CommandResult } from "../command-runtime/run.ts";
import { checkSetRules } from "./set-rules.ts";
import { batchProblem, chatWrite, selectionProblem, writeRefusal } from "./write-checks.ts";
import {
  pendingGrantOf,
  recurringRoutineFor,
  routineGrantOption,
} from "../routines/routine-grants.ts";
import {
  ownerContext,
  type AgentContext,
  type McpCallFirst,
  type Runtime,
  type WritePreview,
} from "../runtime.ts";
import { CODE_RUN, inputOf, sourceOf } from "../command-runtime/command-names.ts";
import { ALLOW_ONCE } from "../conversations/permission-choices.ts";
import { fieldsOf } from "../conversations/write-input.ts";
import { runsUnasked } from "./auto-allow.ts";
import { routineCreateQuestion, runQuestion, writeQuestion } from "./wordings.ts";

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
  const command = chatWrite(call);
  if (command === undefined) {
    return undefined;
  }
  const input = inputOf(call) ?? {};
  // A call that can't run, for who the person is or a wrong input, is refused as it is, unasked.
  if (!Value.Check(command.input, input)) {
    return undefined;
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  return mayRun(as.person, command) ? { command, input, as } : undefined;
}

/** What happens before the call. A tool of an MCP server may be set to run without asking. */
async function firstFor({ command, input, as }: Write): Promise<McpCallFirst> {
  if (!asksFirst(command, input)) {
    return "run";
  }
  return command.name === "mcp.call" ? ((await as.mcpCallFirst?.(input)) ?? "ask") : "ask";
}

/** The call as it is kept until the person answers, with where a call to an MCP server goes. */
async function keptCall(as: AgentContext, { command, input }: RunAsk): Promise<CommandCall> {
  const key = { command, input: canonical(input) };
  const server = command === "mcp.call" ? (await as.preview(command, input)).server : undefined;
  return server === undefined ? key : { ...key, server };
}

function isRecurringRoutineCreate(command: string, input: unknown): boolean {
  return command === "routine.create" && typeof fieldsOf(input).get("schedule") === "string";
}

function routineWriteQuestion(
  base: Question,
  routine: Routine,
  target: RoutineGrantTarget,
): Question {
  const first = base.options[0];
  const refuse = base.options[1] ?? { label: "Don't allow", description: "Don't run it." };
  return {
    ...base,
    options: [
      { label: ALLOW_ONCE, description: first?.description ?? "Run it once." },
      routineGrantOption(routine, target),
      refuse,
    ],
  };
}

interface WriteOpenSpec {
  readonly question: Question;
  readonly feedback?: string;
  readonly routineGrant?: PendingGrant;
  readonly testRun?: true;
}

function writeOpenSpec(
  key: CommandCall,
  input: unknown,
  shown: WritePreview,
  routine: Routine | undefined,
): WriteOpenSpec | { block: string } {
  if (key.command === "load.schedule.apply" && shown.summary === undefined) {
    return {
      block:
        "Run load.schedule.preview again. The version is out of date or the schedules could not be verified. Review the current proposal before asking again.",
    };
  }
  if (isRecurringRoutineCreate(key.command, input)) {
    return { question: routineCreateQuestion(key.command, input), testRun: true };
  }
  const base = writeQuestion(key.command, input, shown);
  if (key.command === "feedback.file") {
    return shown.summary === undefined
      ? { block: "Use hosted Dipper chat with a configured private inbox to send feedback." }
      : { question: base, feedback: shown.summary };
  }
  const grantable = routine === undefined ? undefined : grantTargetOf(key.command, input);
  if (routine === undefined || grantable === undefined) {
    return { question: base };
  }
  return {
    question: routineWriteQuestion(base, routine, grantable),
    routineGrant: pendingGrantOf(routine, key.command, grantable),
  };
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
  const first = write === undefined ? "run" : await firstFor(write);
  if (write === undefined || first === "run") {
    return undefined;
  }
  return first === "ask" ? askFirst(runtime, { call, write }, api, context) : first;
}

/** Asks the person about the call, unless a routine's grant or the approval mode answers for them. */
async function askFirst(
  runtime: Runtime,
  { call, write }: { readonly call: ToolHookCall; readonly write: Write },
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const ask = { command: write.command.name, input: write.input };
  const problem =
    writeRefusal(write.as, ask.command, ask.input) ?? (await selectionProblem([ask], api, context));
  if (problem !== undefined) {
    return { block: problem };
  }
  const routine = await recurringRoutineFor(write.as, api.conversationId);
  const key = await keptCall(write.as, ask);
  if (
    routine !== undefined &&
    routine.grants.some((g) => grantMatches(g, key.command, write.input))
  ) {
    return undefined;
  }
  const id = `write-${call.id}`;
  const shown = await write.as.preview(key.command, write.input);
  const spec = writeOpenSpec(key, write.input, shown, routine);
  if ("block" in spec) {
    return spec;
  }
  const { question } = spec.question;
  const judged = { callId: call.id, command: write.command, input: write.input, question };
  if (routine === undefined && (await runsUnasked(runtime, judged, api, context))) {
    return undefined;
  }
  await openWrite(runtime, { id, key, spec }, api, context);
  return {
    block: `Dipper asked the person whether to run ${whatOf(key)}. End your turn now. If they allow it, Dipper runs it itself, and their answer arrives as their next message with the result. Don't run it again.`,
  };
}

async function openWrite(
  runtime: Runtime,
  { id, key, spec }: { id: string; key: CommandCall; spec: WriteOpenSpec },
  api: HookApi,
  context: PiContext,
): Promise<void> {
  await runtime.harness().commit(async (tx) => {
    await openQuestions(tx, api.conversationId, {
      id,
      kind: "write",
      call: spec.feedback === undefined ? key : { ...key, feedback: spec.feedback },
      questions: [spec.question],
      ...(spec.routineGrant === undefined ? {} : { routineGrant: spec.routineGrant }),
      ...(spec.testRun === undefined ? {} : { testRun: true }),
    });
  }, context);
}

/** Keeps the exact calls the person can allow, whether from a code run, ask_together, or a cube draft batch. */
export async function keepBatch(
  runtime: Runtime,
  { conversationId, callId }: { readonly conversationId: ConversationId; readonly callId: string },
  { asks, question }: { readonly asks: readonly RunAsk[]; readonly question: Question },
  context: PiContext,
): Promise<void> {
  const as = await ownerContext(runtime, runtime.harness(), conversationId, context);
  const calls = await Promise.all(asks.map(async (ask) => keptCall(as, ask)));
  const id = `write-${callId}`;
  await runtime.harness().commit(async (tx) => {
    await openQuestions(tx, conversationId, { id, kind: "write", calls, questions: [question] });
  }, context);
}

/** Scripted writes always wait for an answer, even when a routine has a grant. */
async function askScript(
  runtime: Runtime,
  call: ToolHookCall,
  asks: readonly RunAsk[],
  api: HookApi,
  context: PiContext,
): Promise<string> {
  const rules = await checkSetRules(runtime, call, api, context, asks);
  if (rules !== undefined) {
    return `No changes listed under asks were queued for approval. ${rules.block}`;
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  const problem = batchProblem(as, asks) ?? (await selectionProblem(asks, api, context));
  if (problem !== undefined) {
    return `No changes listed under asks were queued for approval. ${problem}`;
  }
  const [only] = asks;
  if (only !== undefined && asks.length === 1) {
    const { command, input } = only;
    const key = await keptCall(as, only);
    const shown = await as.preview(command, input);
    // A script can neither use nor create a standing grant.
    const spec = writeOpenSpec(key, input, shown, undefined);
    if ("block" in spec) {
      return spec.block;
    }
    await openWrite(runtime, { id: `write-${call.id}`, key, spec }, api, context);
  } else {
    const question = await runQuestion(as, asks);
    await keepBatch(
      runtime,
      { conversationId: api.conversationId, callId: call.id },
      { asks, question },
      context,
    );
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
  return { ...shown, output: [...(shown.output ?? []), { type: "text", text: note }] };
}
