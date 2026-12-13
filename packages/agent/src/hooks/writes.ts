// The agent asks the person before a write that takes effect straight away, before an external
// command, and once after a code run that lists changes under asks (concept/commands.md,
// concept/sandbox.md). The hook only refuses and asks: the call runs only through the person's
// "Allow" answer, never through anything the AI model calls. Dipper then runs the exact call(s)
// kept with the question as the person, once, and reports the result (hooks/allowed.ts, messages.ts).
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
  escapeClosingTag,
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
import type { Answer, Question } from "../browser.ts";
import {
  PageDoc,
  QuestionsDoc,
  type CommandCall,
  type PendingGrant,
} from "../conversations/docs.ts";
import { dipperNote } from "../content/notes.ts";
import { resultIn, textBlocks } from "../content/blocks.ts";
import { CODE_RUN, isCode } from "../conversations/shown.ts";
import {
  pendingGrantOf,
  recurringRoutineFor,
  routineGrantOption,
} from "../routines/routine-grants.ts";
import type { AgentContext } from "../support/context.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { RUN_COMMAND } from "../command-runtime/command-names.ts";
import {
  ALLOW,
  ALLOW_ALWAYS_ROUTINE,
  ALLOW_ONCE,
  CREATE_AND_TEST,
  CREATE_ONLY,
  fieldsOf,
} from "./approval.ts";
import { runsUnasked } from "./auto-allow.ts";
import { sourceOf } from "./results.ts";
import {
  routineCreateQuestion,
  runQuestion,
  shownOf,
  writeQuestion,
  type Shown,
} from "./wordings.ts";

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
export function chatWrite(call: Pick<ToolHookCall, "name" | "arguments">): Command | undefined {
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
  const input = call.name === RUN_COMMAND ? (call.arguments["input"] ?? {}) : call.arguments;
  // A call that can't run, for who the person is or a wrong input, is refused as it is, unasked.
  if (!Value.Check(command.input, input)) {
    return undefined;
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  return mayRun(as.person, command) ? { command, input, as } : undefined;
}

const same = (a: CommandCall) => (b: CommandCall) => a.command === b.command && a.input === b.input;

const ALLOWING_CHOICES: ReadonlySet<string> = new Set([
  ALLOW,
  ALLOW_ONCE,
  ALLOW_ALWAYS_ROUTINE,
  CREATE_AND_TEST,
  CREATE_ONLY,
]);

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
  shown: Shown,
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

async function beforeWrite(
  write: { command: Command; input: unknown },
  api: HookApi,
  context: PiContext,
) {
  const unread = unreadVersion(write.command.name, write.input);
  if (unread !== undefined) {
    return { block: unread };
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
  const shown = await shownOf(write.as, key.command, write.input);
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

/** Whether the person picked Allow (or a routine permission/creation allowing option). */
export function allows(answers: readonly Answer[]): boolean {
  return answers.some(({ picked = [] }) => picked.some((choice) => ALLOWING_CHOICES.has(choice)));
}

/** Whether the person chose "Allow always for this routine". */
export function allowsAlwaysForRoutine(answers: readonly Answer[]): boolean {
  return answers.some(({ picked = [] }) => picked.includes(ALLOW_ALWAYS_ROUTINE));
}

/** Whether the person chose "Create & test now" for a new recurring routine. */
export function wantsTestRun(answers: readonly Answer[]): boolean {
  return answers.some(({ picked = [] }) => picked.includes(CREATE_AND_TEST));
}

/**
 * The writes or external commands Dipper asked about in one question, and the question the person
 * saw. A code run's changes are asked about together (concept/sandbox.md).
 */
export interface AskedWrite {
  readonly calls: readonly CommandCall[];
  /** The question, such as "Publish Weekly sales?". */
  readonly question: string;
}

/** A call as the note names it. A closing tag inside the input is broken up, so the note ends where Dipper ends it. */
const whatOf = (call: CommandCall): string =>
  escapeClosingTag(`${call.command} with ${call.input}`, "dipper-note");

/** The person's choice as the chat shows it, then what it means for the AI model, in a note. */
function noted({ question }: AskedWrite, choice: string, note: string) {
  const shown = `${choice}: ${question.replace(/\?$/, "")}`;
  return (typed: readonly string[] = []): string =>
    `${[shown, ...typed].join(". ")}${dipperNote(note)}`;
}

/**
 * The person's refusal of a write or external command: their choice as the chat shows it ("Not
 * allowed: Publish Weekly sales"), with anything they typed, then a note that it is final. A
 * refused batch runs none of its calls.
 */
export function refusedAnswer(asked: AskedWrite, answers: readonly Answer[]): string {
  const typed = answers.flatMap(({ other }) => (other === undefined ? [] : [other]));
  const [only, ...more] = asked.calls;
  const note =
    only !== undefined && more.length === 0
      ? `The person didn't allow ${whatOf(only)}. Don't run it or try another way.`
      : `The person didn't allow these ${String(asked.calls.length)} calls, so none of them ran: ${asked.calls.map(whatOf).join("; ")}. Don't run them or try another way.`;
  return noted(asked, "Not allowed", note)(typed);
}

/** How an allowed call went when Dipper ran it: whether it worked, and what the AI model reads. */
export interface Ran {
  readonly ok: boolean;
  /** The command's result or error, labeled as a tool result is. */
  readonly result: string;
  readonly openedApp?: { readonly app: string; readonly path: string; readonly title: string };
  readonly openedConversation?: string | undefined;
  readonly testRunNote?: string | undefined;
}

function permissionScopeNote(grant: PendingGrant | undefined): string {
  return grant === undefined
    ? "Their permission covered that one call, never a later or changed one."
    : `Dipper also saved standing permission for this routine (${escapeClosingTag(grant.label, "dipper-note")}).`;
}

/**
 * The person's Allow of a write or external command, after Dipper ran it: their choice as the
 * chat shows it ("Allowed: Publish Weekly sales"), then a note with how the call went, so the AI
 * model never runs it itself.
 */
export function allowedAnswer(
  asked: AskedWrite,
  ran: readonly Ran[],
  options?: { readonly grant?: PendingGrant | undefined },
): string {
  const went = ({ ok }: Ran) => (ok ? "it worked" : "it failed");
  // The result is data, and a closing tag inside it is broken up as one inside the input is.
  const data = ({ result }: Ran) => escapeClosingTag(result, "dipper-note");
  const [only, ...more] = asked.calls;
  const [first] = ran;
  if (only !== undefined && first !== undefined && more.length === 0) {
    const extra =
      first.testRunNote === undefined
        ? ""
        : ` ${escapeClosingTag(first.testRunNote, "dipper-note")}`;
    const note = `The person allowed ${whatOf(only)}. Dipper ran that exact call once, and ${went(first)}. Don't run it again: say how it went. ${permissionScopeNote(options?.grant)}${extra} Its result:\n${data(first)}`;
    return noted(asked, "Allowed", note)();
  }
  const each = asked.calls.map((call, index) => {
    const one = ran[index] ?? { ok: false, result: "Not run." };
    return `${String(index + 1)}. ${whatOf(call)}: ${went(one)}. Its result:\n${data(one)}`;
  });
  const note = `The person allowed these ${String(asked.calls.length)} calls. Dipper ran each exact call once, one by one. Don't run them again: say how each went. Their permission covered these calls, never a later or changed one.\n${each.join("\n")}`;
  return noted(asked, "Allowed", note)();
}
