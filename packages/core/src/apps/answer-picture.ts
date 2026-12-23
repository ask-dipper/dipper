// A PNG of an answer the agent showed: the page that shows that answer alone
// (packages/ui/src/client/chat/answer-page.tsx), opened in a headless browser as the person.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { ANSWER } from "./answer.ts";
import { capturePage } from "./render.ts";

const NO_PNG =
  "PNG downloads need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";

/** Who the answer is drawn for, and what draws it. Without `renderToken`, the local picker. */
export interface AnswerSite extends Pick<Context, "webUrl" | "renderToken" | "capture"> {
  readonly email: string;
}

export async function answerPicture(
  { webUrl, renderToken, email, capture = capturePage }: AnswerSite,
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
      : { url, renderToken: renderToken({ kind: "answer", conversation, callId }) };
  return capture({ ...target, format: "png", component: ANSWER });
}
