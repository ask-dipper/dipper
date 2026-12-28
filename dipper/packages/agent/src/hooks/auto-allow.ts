// Lets a write run without Dipper's "Allow?" (concept/commands.md), by the
// conversation's approval mode. Manual always asks. Auto asks a judge, which reads the person's
// own recent typed messages, the agent's message before each, and the call: a clear yes runs the
// call the AI model sent, which is the call the judge read.
// Only a call core lets run unasked (mayAutoAllow), and the chat shows Dipper didn't ask. Changes
// one question would cover run so only when each of them may.
import type { Context as PiContext } from "@earendil-works/chord/context";
import { mayAutoAllow, type Command } from "@dipper/core";
import type { HookApi } from "@earendil-works/pi-durable";
import { modeOf } from "../conversations/approval-mode.ts";
import { InfoDoc } from "../conversations/docs.ts";
import { recordUnasked } from "../conversations/questions-state.ts";
import type { Runtime } from "../runtime.ts";
import { saidIn } from "./judged-context.ts";

/** One write a judge is asked about: its command and input, and Dipper's question about it. */
interface Change {
  readonly command: Pick<Command, "name" | "effects">;
  readonly input: unknown;
  /** Such as "Remove the metric orders.big_orders?". */
  readonly question: string;
}

/** A write on its own. */
export interface Asking extends Change {
  readonly callId: string;
}

/** Several writes one question would cover, each with a question of its own for the judge. */
export interface AskingTogether {
  readonly callId: string;
  /** The question for all of them, such as "Make these 4 changes?". */
  readonly question: string;
  readonly changes: readonly Change[];
}

/** What deciding needs of the runtime: the conversations, and the judge when there is one. */
type Unasking = Pick<Runtime, "harness" | "judge">;

/** What the chat shows in place of the question, such as "Ran without asking: Archive Weekly sales". */
const unaskedLine = (question: string): string =>
  `Ran without asking: ${question.replace(/\?$/, "")}`;

/** Each question's lowest probability over the changes, so the record shows the least clear yes. */
function lowest(
  each: readonly Readonly<Record<string, number>>[],
): Readonly<Record<string, number>> {
  const least: Record<string, number> = {};
  for (const [key, value] of each.flatMap((one) => Object.entries(one))) {
    least[key] = Math.min(least[key] ?? value, value);
  }
  return least;
}

/**
 * The probability of yes for each of the judge's questions when it says the person asked for every
 * change, or undefined when the person is to be asked.
 */
async function judgedYes(
  runtime: Unasking,
  changes: readonly Change[],
  api: Pick<HookApi, "conversationId">,
  context: PiContext,
): Promise<Readonly<Record<string, number>> | undefined> {
  const conversation = await runtime.harness().conversation(api.conversationId, context);
  const said = conversation === undefined ? undefined : await saidIn(conversation);
  const { judge } = runtime;
  if (said === undefined || judge === undefined) {
    return undefined;
  }
  const verdicts = await Promise.all(
    changes.map(async ({ command, input, question }) =>
      judge({ ...said, command: command.name, input, question }, context.abortSignal),
    ),
  );
  return verdicts.every(({ allow }) => allow)
    ? lowest(verdicts.map(({ probabilities = {} }) => probabilities))
    : undefined;
}

/**
 * Whether the changes may run unasked: only calls core lets run so, in Auto when the judge says the
 * person asked for each. One that must ask, or isn't a clear yes, has them all asked about. Keeps
 * what the chat shows of it with the conversation's questions. The mode is read again as that is
 * kept, so a person who moved to a more careful mode while the judge was deciding is asked.
 */
async function runUnasked(
  runtime: Unasking,
  { callId, line, changes }: Pick<AskingTogether, "callId" | "changes"> & { readonly line: string },
  api: Pick<HookApi, "conversationId">,
  context: PiContext,
): Promise<boolean> {
  if (changes.length === 0 || !changes.every((each) => mayAutoAllow(each.command, each.input))) {
    return false;
  }
  const hasJudge = runtime.judge !== undefined;
  const harness = runtime.harness();
  const info = await harness.snapshot(InfoDoc, api.conversationId, context);
  const mode = modeOf(info, hasJudge);
  if (mode !== "auto") {
    return false;
  }
  const probabilities = await judgedYes(runtime, changes, api, context);
  if (probabilities === undefined) {
    return false;
  }
  return harness.commit(async (tx) => {
    const now = await tx.doc(InfoDoc, api.conversationId);
    if (modeOf(now, runtime.judge !== undefined) !== mode) {
      return false;
    }
    await recordUnasked(tx, api.conversationId, {
      callId,
      line,
      probabilities: { ...probabilities },
      mode,
    });
    return true;
  }, context);
}

/** Whether the call may run unasked. */
export async function runsUnasked(
  runtime: Unasking,
  { callId, ...change }: Asking,
  api: Pick<HookApi, "conversationId">,
  context: PiContext,
): Promise<boolean> {
  const line = unaskedLine(change.question);
  return runUnasked(runtime, { callId, line, changes: [change] }, api, context);
}

/** Whether all the changes may run unasked. The chat names each, as the question would have. */
export async function runTogetherUnasked(
  runtime: Unasking,
  { callId, question, changes }: AskingTogether,
  api: Pick<HookApi, "conversationId">,
  context: PiContext,
): Promise<boolean> {
  const each = changes.map((change) => change.question.replace(/\?$/, "")).join("; ");
  const line = `${unaskedLine(question)}: ${each}`;
  return runUnasked(runtime, { callId, line, changes }, api, context);
}
