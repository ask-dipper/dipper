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
  commandsOn,
  grantMatches,
  grantTargetOf,
  mayRun,
  unreadVersion,
  type Command,
  type Routine,
  type RoutineGrantTarget,
  type RunAsk,
  type Surface,
} from "@dipper/core";
import { Value } from "typebox/value";
import { workspaceRefusal } from "../support/commands.ts";
import type { Question } from "../browser.ts";
import {
  PageDoc,
  QuestionsDoc,
  type CommandCall,
  type PendingGrant,
} from "../conversations/docs.ts";
import { resultIn, textBlocks } from "../content/blocks.ts";
import { isCode } from "../conversations/shown.ts";
import {
  pendingGrantOf,
  recurringRoutineFor,
  routineGrantOption,
} from "../routines/routine-grants.ts";
import type { AgentContext } from "../support/context.ts";
import { writePreview, type WritePreview } from "../support/write-preview.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { CODE_RUN, inputOf, sourceOf, type Call } from "../command-runtime/command-names.ts";
import { ALLOW_ONCE } from "../conversations/permission-choices.ts";
import { fieldsOf } from "../conversations/write-input.ts";
import { runsUnasked } from "./auto-allow.ts";
import { routineCreateQuestion, runQuestion, writeQuestion } from "./wordings.ts";

const CHAT: Surface = { name: "chat" };

/** JSON with object keys sorted, so the same input always gives the same text. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, each: unknown) =>
    typeof each === "object" && each !== null && !Array.isArray(each)
      ? Object.fromEntries(Object.entries(each).toSorted(([a], [b]) => a.localeCompare(b)))
      : each,
  );
}

/** The chat's write or external command a call runs, if it runs one. */
export function chatWrite(call: Call): Command | undefined {
  const name = sourceOf(call);
  const command = commandsOn(CHAT).find((each) => each.name === name);
  return command === undefined || command.effects === "read" ? undefined : command;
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
): Promise<
  { readonly command: Command; readonly input: unknown; readonly as: AgentContext } | undefined
> {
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

const same = (a: CommandCall) => (b: CommandCall) => a.command === b.command && a.input === b.input;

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
  readonly routineGrant?: PendingGrant;
  readonly testRun?: true;
}

function writeOpenSpec(
  key: CommandCall,
  input: unknown,
  shown: WritePreview,
  routine: Routine | undefined,
): WriteOpenSpec {
  if (isRecurringRoutineCreate(key.command, input)) {
    return { question: routineCreateQuestion(key.command, input), testRun: true };
  }
  const base = writeQuestion(key.command, input, shown);
  const grantable = routine === undefined ? undefined : grantTargetOf(key.command, input);
  if (routine === undefined || grantable === undefined) {
    return { question: base };
  }
  return {
    question: routineWriteQuestion(base, routine, grantable),
    routineGrant: pendingGrantOf(routine, key.command, grantable),
  };
}

function writeRefusal(as: AgentContext, name: string, input: unknown): string | undefined {
  const refusal = "workspace" in as ? workspaceRefusal(name, input) : undefined;
  return refusal ?? unreadVersion(name, input);
}

async function beforeWrite(
  write: { command: Command; input: unknown; as: AgentContext },
  api: HookApi,
  context: PiContext,
) {
  const reason = writeRefusal(write.as, write.command.name, write.input);
  if (reason !== undefined) {
    return { block: reason };
  }
  if (write.command.name === "app.workbook.edit" || write.command.name === "app.workbook.refresh") {
    const page = await api.snapshot(PageDoc, api.conversationId, context);
    const selection = page?.workbook;
    const input = fieldsOf(write.input);
    if (
      selection &&
      input.get("app") === selection.app &&
      (selection.pending || input.get("revision") !== selection.revision)
    ) {
      return {
        block:
          "Check the selection with the person before editing. It was unsaved or its revision differs from this edit. Have them finish saving or reload, then send the selection again.",
      };
    }
  }
  return undefined;
}

/**
 * Refuses a write or external command that takes effect straight away, and asks the person. Their
 * Allow runs the call kept here, so the AI model never runs one itself. A write to a draft runs
 * unasked, and so does one the person's own message asked for, outside a recurring routine
 * (hooks/auto-allow.ts).
 */
export async function checkWrite(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const write = await writeOf(runtime, call, api, context);
  if (write === undefined || !asksFirst(write.command, write.input)) {
    return undefined;
  }
  const refusal = await beforeWrite(write, api, context);
  if (refusal) {
    return refusal;
  }
  const routine = await recurringRoutineFor(write.as, api.conversationId);
  const key = { command: write.command.name, input: canonical(write.input) };
  if (
    routine !== undefined &&
    routine.grants.some((g) => grantMatches(g, key.command, write.input))
  ) {
    return undefined;
  }
  const id = `write-${call.id}`;
  const shown = await writePreview(write.as, key.command, write.input);
  const { question, warehouse } = writeQuestion(key.command, write.input, shown);
  const judged = { callId: call.id, command: write.command, input: write.input, question };
  if (routine === undefined && !warehouse && (await runsUnasked(runtime, judged, api, context))) {
    return undefined;
  }
  const spec = writeOpenSpec(key, write.input, shown, routine);
  await runtime.harness().commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, api.conversationId);
    // One question per call, kept beside any other questions of the same run.
    const asked = doc.open.some(
      (open) => open.id === id || (open.call !== undefined && same(key)(open.call)),
    );
    if (!asked) {
      doc.open.push({
        id,
        kind: "write",
        call: key,
        questions: [spec.question],
        ...(spec.routineGrant === undefined ? {} : { routineGrant: spec.routineGrant }),
        ...(spec.testRun === undefined ? {} : { testRun: true }),
      });
    }
  }, context);
  return {
    block: `Dipper asked the person whether to run ${key.command} with ${key.input}. End your turn now. If they allow it, Dipper runs it itself, and their answer arrives as their next message with the result. Don't run it again.`,
  };
}

/** Keeps the exact calls the person can allow, whether from a code run, ask_together, or a cube draft batch. */
export async function keepBatch(
  runtime: Runtime,
  { conversationId, callId }: { readonly conversationId: ConversationId; readonly callId: string },
  { asks, question }: { readonly asks: readonly RunAsk[]; readonly question: Question },
  context: PiContext,
): Promise<void> {
  const calls = asks.map(({ command, input }) => ({ command, input: canonical(input) }));
  const id = `write-${callId}`;
  await runtime.harness().commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, conversationId);
    if (!doc.open.some((open) => open.id === id)) {
      doc.open.push({ id, kind: "write", calls, questions: [question] });
    }
  }, context);
}

/** The changes a code run's result lists for the person's answer, if any. */
function asksOf(call: ToolHookCall, result: ToolExecutionResult): readonly RunAsk[] {
  if (sourceOf(call) !== CODE_RUN || result.isError === true) {
    return [];
  }
  return resultIn(textBlocks(result.output ?? []), isCode)?.result.asks ?? [];
}

/**
 * After a code run, asks the person once about the changes it listed, and tells the AI model to
 * end its turn. Any other result passes as it is.
 */
export async function askBatch(
  runtime: Runtime,
  call: ToolHookCall,
  result: ToolExecutionResult,
  { api, context }: { readonly api: HookApi; readonly context: PiContext },
): Promise<ToolExecutionResult> {
  const asks = asksOf(call, result);
  if (asks.length === 0) {
    return result;
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  const question = await runQuestion(as, asks);
  await keepBatch(
    runtime,
    { conversationId: api.conversationId, callId: call.id },
    { asks, question },
    context,
  );
  const note = `Dipper asked the person once whether to run the ${String(asks.length)} changes the script listed under asks. End your turn now. If they allow it, Dipper runs them itself, one by one, and their answer arrives as their next message with each result. Don't run them yourself.`;
  return { ...result, output: [...(result.output ?? []), { type: "text", text: note }] };
}
