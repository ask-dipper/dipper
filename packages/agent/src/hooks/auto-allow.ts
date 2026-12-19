// Lets a write run without Dipper's "Allow?" (concept/commands.md), by the
// conversation's approval mode. Manual always asks. Auto asks a judge, which reads the person's
// own recent typed messages, the agent's message before each, and the call: a clear yes runs the
// call the AI model sent, which is the call the judge read. Approve all runs it and reads nothing.
// Either way only a call core lets run unasked (mayAutoAllow), and the chat shows Dipper didn't ask.
import type { Context as PiContext } from "@earendil-works/chord/context";
import { mayAutoAllow, type Command } from "@dipper/core";
import type { HookApi } from "@earendil-works/pi-durable";
import { effectiveApproval } from "../conversations/approval-mode.ts";
import { InfoDoc } from "../conversations/docs.ts";
import { recordUnasked } from "../conversations/questions-state.ts";
import type { Runtime } from "../runtime.ts";
import { saidIn } from "./judged-context.ts";

/** The write a judge is asked about: its command and input, and Dipper's question about it. */
export interface Asking {
  readonly callId: string;
  readonly command: Pick<Command, "name" | "effects">;
  readonly input: unknown;
  /** Such as "Remove the metric orders.big_orders?". */
  readonly question: string;
}

/** What deciding needs of the runtime: the conversations, and the judge when there is one. */
type Unasking = Pick<Runtime, "harness" | "judge">;

/** The modes that let a write run unasked, with how the chat's line about one starts. */
const STARTS = { auto: "Ran without asking", all: "Ran in Approve all" } as const;

/** What the chat shows in place of the question, such as "Ran without asking: Archive Weekly sales". */
const unaskedLine = (mode: keyof typeof STARTS, question: string): string =>
  `${STARTS[mode]}: ${question.replace(/\?$/, "")}`;

/**
 * The probability of yes for each of the judge's questions when it says the person asked for the
 * call, or undefined when the person is to be asked.
 */
async function judgedYes(
  runtime: Unasking,
  { command, input, question }: Asking,
  api: Pick<HookApi, "conversationId">,
  context: PiContext,
): Promise<Readonly<Record<string, number>> | undefined> {
  const conversation = await runtime.harness().conversation(api.conversationId, context);
  const said = conversation === undefined ? undefined : await saidIn(conversation);
  if (said === undefined || runtime.judge === undefined) {
    return undefined;
  }
  const judged = { ...said, command: command.name, input, question };
  const { allow, probabilities = {} } = await runtime.judge(judged, context.abortSignal);
  return allow ? probabilities : undefined;
}

/**
 * Whether the call may run unasked: only a call core lets run so, in Approve all, or in Auto when
 * the judge says the person asked for it. Keeps what the chat shows of it with the conversation's
 * questions. The mode is read again as that is kept, so a person who moved to a more careful mode
 * while the judge was deciding is asked.
 */
export async function runsUnasked(
  runtime: Unasking,
  asking: Asking,
  api: Pick<HookApi, "conversationId">,
  context: PiContext,
): Promise<boolean> {
  if (!mayAutoAllow(asking.command, asking.input)) {
    return false;
  }
  const hasJudge = runtime.judge !== undefined;
  const harness = runtime.harness();
  const info = await harness.snapshot(InfoDoc, api.conversationId, context);
  const mode = effectiveApproval(info?.approval, hasJudge);
  if (mode === "manual") {
    return false;
  }
  const probabilities = mode === "all" ? {} : await judgedYes(runtime, asking, api, context);
  if (probabilities === undefined) {
    return false;
  }
  return harness.commit(async (tx) => {
    const now = await tx.doc(InfoDoc, api.conversationId);
    if (effectiveApproval(now.approval, hasJudge) !== mode) {
      return false;
    }
    await recordUnasked(tx, api.conversationId, {
      callId: asking.callId,
      line: unaskedLine(mode, asking.question),
      probabilities: { ...probabilities },
      mode,
    });
    return true;
  }, context);
}
