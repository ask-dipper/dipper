// The page of a chart that is in no conversation (concept/chat.md#answers), while its PNG is drawn:
// one of answer.export, or of the developer support window, whose chats never reach this server.
// The page reads the answer where it would read a conversation's, so this route comes before chat's.
import { randomUUID } from "node:crypto";
import type { ShownAnswer } from "@dipper/agent/browser";
import { failure, type Context } from "@dipper/core";
import { Router, type Request } from "express";
import { drawsAnswer, type RequestPerson } from "./person.ts";

/** The call every held answer is under. */
const CALL = "answer";

const held = new Map<string, { readonly email: string; readonly answer: ShownAnswer }>();

/** Holds an answer in this process until its picture is drawn. */
export const heldAnswers: NonNullable<Context["heldAnswers"]> = {
  hold: (email, answer) => {
    const conversation = `held-${randomUUID()}`;
    held.set(conversation, { email, answer });
    return {
      conversation,
      call: CALL,
      release: () => {
        held.delete(conversation);
      },
    };
  },
};

/** The renderer that was given this answer to draw, or on a picker stack, the person themselves. */
function mayDraw(person: RequestPerson | undefined, email: string, conversation: string): boolean {
  if (person?.email !== email) {
    return false;
  }
  return person.via === "render"
    ? drawsAnswer(person.scope, { conversation, call: CALL })
    : person.via === "picker";
}

export function heldAnswerRoutes(
  whoIs: (request: Request) => Promise<RequestPerson | undefined>,
): Router {
  const router = Router();
  router.get("/api/chat/conversations/:id/answers/:callId", async (request, response, next) => {
    const { id, callId } = request.params;
    const item = callId === CALL ? held.get(id) : undefined;
    if (item === undefined) {
      next();
      return;
    }
    if (mayDraw(await whoIs(request), item.email, id)) {
      response.json({ ok: true, result: item.answer });
      return;
    }
    response
      .status(403)
      .json(failure("forbidden", "Only the chart renderer can read this answer."));
  });
  return router;
}
