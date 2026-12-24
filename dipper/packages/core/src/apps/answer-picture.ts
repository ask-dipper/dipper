// A PNG of an answer the agent showed: the page that shows that answer alone
// (packages/ui/src/client/chat/answer-page.tsx), opened in a headless browser as the person.
import type { ShownAnswer } from "../chat/conversation-schema.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { ANSWER } from "./answer.ts";
import { capturePage } from "./render.ts";

const NO_PNG =
  "PNG downloads need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";

/** Who the answer is drawn for, and what draws it. Without `renderToken`, the local picker. */
export interface AnswerSite extends Pick<Context, "webUrl" | "renderToken" | "capture" | "signal"> {
  readonly email: string;
}

export async function answerPicture(
  { webUrl, renderToken, email, signal, capture = capturePage }: AnswerSite,
  conversation: string,
  callId: string,
): Promise<Buffer> {
  if (webUrl === undefined) {
    throw new CommandError("upstream", NO_PNG);
  }
  const url = `${webUrl}/chat/${encodeURIComponent(conversation)}/answers/${encodeURIComponent(callId)}`;
  const target =
    renderToken === undefined
      ? { url: `${url}?as=${encodeURIComponent(email)}` }
      : { url, renderToken: () => renderToken({ kind: "answer", conversation, callId }) };
  return capture({ ...target, owner: email, signal, format: "png", component: ANSWER });
}

/** A picture of an answer that is in no conversation, on a page the web server lends it. */
export async function drawnAnswer(context: Context, answer: ShownAnswer): Promise<Buffer> {
  const { heldAnswers, person } = context;
  if (heldAnswers === undefined) {
    throw needsWebServer(context, "Drawing a PNG", "PNG downloads aren't set up here.");
  }
  const { conversation, call, release } = heldAnswers.hold(person.email, answer);
  try {
    return await answerPicture({ ...context, email: person.email }, conversation, call);
  } finally {
    release();
  }
}
