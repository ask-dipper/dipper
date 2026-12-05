// Lets a write run without Dipper's "Allow?" when the person's own message already asked for
// exactly that call (concept/commands.md). The judge reads the person's last typed message, the
// agent's message before it, and the call. A clear yes runs the call the AI model sent, which is
// the call the judge read, and the chat shows that Dipper didn't ask. Anything else asks as before.
import type { Context as PiContext } from "@earendil-works/chord/context";
import { mayAutoAllow, type Command } from "@dipper/core";
import type { HookApi } from "@earendil-works/pi-durable";
import { QuestionsDoc } from "../conversations/docs.ts";
import type { Runtime } from "../runtime.ts";
import { saidIn } from "./judged-context.ts";

/** The write a judge is asked about: its command and input, and Dipper's question about it. */
export interface Asking {
  readonly callId: string;
  readonly command: Command;
  readonly input: unknown;
  /** Such as "Remove the metric orders.big_orders?". */
  readonly question: string;
}

/** What the chat shows in place of the question, such as "Ran without asking: Archive Weekly sales". */
const unaskedLine = (question: string): string =>
  `Ran without asking: ${question.replace(/\?$/, "")}`;

/**
 * Whether the call may run unasked: only with a judge, for a command it may judge, when the judge
 * says the person asked for it. Keeps what the chat shows of it with the conversation's questions.
 */
export async function runsUnasked(
  runtime: Runtime,
  { callId, command, input, question }: Asking,
  api: HookApi,
  context: PiContext,
): Promise<boolean> {
  const { judge } = runtime;
  if (judge === undefined || !mayAutoAllow(command, input)) {
    return false;
  }
  const conversation = await runtime.harness().conversation(api.conversationId, context);
  const said = conversation === undefined ? undefined : await saidIn(conversation);
  if (said === undefined) {
    return false;
  }
  const judged = { ...said, command: command.name, input, question };
  const { allow, probabilities = {} } = await judge(judged, context.abortSignal);
  if (!allow) {
    return false;
  }
  await runtime.harness().commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, api.conversationId);
    doc.unasked = [
      ...(doc.unasked ?? []),
      { callId, line: unaskedLine(question), probabilities: { ...probabilities } },
    ];
  }, context);
  return true;
}
