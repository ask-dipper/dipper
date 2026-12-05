// A code run's changes that would ask the person first, asked about in one question after the run
// (concept/sandbox.md). The run lists them and Dipper keeps them with the question, so a yes covers
// exactly those calls with those inputs: Dipper runs them as the person, one by one, and reports
// each. A refusal runs none of them. The AI model never runs them itself.
import type { Context as PiContext } from "@earendil-works/chord/context";
import type {
  ConversationId,
  HookApi,
  ToolExecutionResult,
  ToolHookCall,
} from "@earendil-works/pi-durable";
import { DRAFT_KINDS, type Context, type RunAsk } from "@dipper/core";
import type { Question } from "../browser.ts";
import { QuestionsDoc } from "../conversations/docs.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { CODE_RUN, isCode, resultIn, textBlocks } from "../conversations/shown.ts";
import { sourceOf } from "./results.ts";
import { batchQuestion } from "./approval.ts";
import {
  canonical,
  publishSummary,
  titleOf,
  verbOf,
  writeQuestion,
  writeTarget,
} from "./writes.ts";

/** The things a batch question counts, as in "Publish these 12 apps?". */
const COUNTED = new Set([
  "app",
  "hub",
  ...DRAFT_KINDS.filter((kind) => kind.batchable !== undefined).map((kind) => kind.singular),
]);

/** "Publish these 12 apps?" when every call does the same to one kind of thing, else a count. */
function batchWording(asks: readonly RunAsk[]): string {
  const count = String(asks.length);
  const [first] = asks;
  const name = first?.command ?? "";
  const { label } = writeTarget(name, first?.input);
  const same = asks.every(
    ({ command, input }) => command === name && writeTarget(command, input).label === label,
  );
  return same && COUNTED.has(label)
    ? `${verbOf(name)} these ${count} ${label}s?`
    : `Make these ${count} changes?`;
}

const EFFECT = "Takes effect straight away.";
const AFTER = "Each takes effect straight away, one by one.";

/** What a change's own question says under Allow, a sentence each, without the words all share. */
function sentencesOf(question: Question): string[] {
  const allowing = (question.options[0]?.description ?? "").replace(EFFECT, "").trim();
  return allowing === "" ? [] : allowing.split(/(?<=[.!?])\s+/);
}

/**
 * One question for changes the agent asked about together (tools/ask-together.ts). Each line holds
 * what the change's own question would say, so the person sees all they allow, such as whether a
 * history load reloads days it has. What every line would repeat is said once, after the list.
 */
export async function togetherQuestion(as: Context, asks: readonly RunAsk[]): Promise<Question> {
  const own = await Promise.all(
    asks.map(async ({ command, input }) =>
      writeQuestion(command, input, {
        title: await titleOf(as, input),
        summary: await publishSummary(as, command, input),
      }),
    ),
  );
  const said = own.map(sentencesOf);
  const shared = (said[0] ?? []).filter((each) => said.every((other) => other.includes(each)));
  const lines = own.map(({ question }, index) => {
    const rest = (said[index] ?? []).filter((each) => !shared.includes(each));
    return [question.replace(/\?$/, rest.length === 0 ? "" : "."), ...rest].join(" ");
  });
  return batchQuestion({
    question: batchWording(asks),
    lines,
    after: [...shared, AFTER].join(" "),
    none: "Run none of them.",
  });
}

/** The one question for the run's changes, each named as its own question would name it. */
async function runQuestion(as: Context, asks: readonly RunAsk[]): Promise<Question> {
  const shown = async ({ command, input }: RunAsk) => ({
    title: await titleOf(as, input),
    summary: asks.length === 1 ? await publishSummary(as, command, input) : undefined,
  });
  const [only] = asks;
  if (only !== undefined && asks.length === 1) {
    return writeQuestion(only.command, only.input, await shown(only));
  }
  const named = await Promise.all(
    asks.map(async (ask) => writeQuestion(ask.command, ask.input, await shown(ask)).question),
  );
  return batchQuestion({
    question: batchWording(asks),
    lines: named.map((each) => each.replace(/\?$/, "")),
    after: AFTER,
    none: "Run none of them.",
  });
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

/** Keeps the exact calls the person can allow, whether from a code run or a cube draft batch. */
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
