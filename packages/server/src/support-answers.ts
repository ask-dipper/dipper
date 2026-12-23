// A developer's conversation lives on their Mac. Only the chart selected for
// download crosses this boundary, for the duration of one authenticated render.
import { randomUUID } from "node:crypto";
import { supportOperation } from "@dipper/agent";
import { ShownAnswer } from "@dipper/agent/browser";
import {
  answerPicture,
  failure,
  NewRating,
  personKey,
  saveRating,
  type Context,
  type FeedbackStore,
} from "@dipper/core";
import type { Request, Router } from "express";
import Type from "typebox";
import { Value } from "typebox/value";
import { drawsAnswer } from "./commands.ts";
import type { RequestPerson } from "./person.ts";

export interface AnswerSite {
  readonly whoIs: (request: Request) => Promise<RequestPerson | undefined>;
  readonly feedback: FeedbackStore;
}

const Rating = Type.Object(
  { ...NewRating.properties, answer: Type.Integer({ minimum: 0, maximum: 999999 }) },
  { additionalProperties: false },
);
const Drawing = Type.Object({ answer: ShownAnswer }, { additionalProperties: false });
const invalid = failure("invalid_input", "Choose an answer in this conversation.");

function drawings(router: Router, site: AnswerSite) {
  const pending = new Map<string, { email: string; answer: ShownAnswer }>();
  router.get("/api/chat/conversations/:id/answers/:callId", async (request, response, next) => {
    const item = pending.get(request.params.id);
    if (item === undefined) {
      next();
      return;
    }
    response.setHeader("cache-control", "no-store");
    const person = await site.whoIs(request);
    if (
      person?.via !== "render" ||
      person.email !== item.email ||
      !drawsAnswer(person.scope, { conversation: request.params.id, call: request.params.callId })
    ) {
      response
        .status(403)
        .json(failure("forbidden", "Only the chart renderer can read this answer."));
      return;
    }
    response.json({ ok: true, result: item.answer });
  });
  return async (as: Context, input: unknown) => {
    if (!Value.Check(Drawing, input)) {
      return invalid;
    }
    if (as.renderToken === undefined || as.webUrl === undefined) {
      return failure("not_set_up", "This workspace cannot render chart downloads.");
    }
    const id = `pi-${randomUUID()}`;
    const { email } = as.person;
    pending.set(id, { email, answer: input.answer });
    try {
      const bytes = await answerPicture({ ...as, email }, id, "answer");
      const base64 = bytes.toString("base64");
      return { ok: true, result: { filename: "answer.png", type: "image/png", base64 } };
    } finally {
      pending.delete(id);
    }
  };
}

export function supportAnswers(
  router: Router,
  site: AnswerSite,
): (as: Context, name: string, input: unknown) => Promise<unknown> {
  const draw = drawings(router, site);
  return async (as: Context, name: string, input: unknown) => {
    const { email } = as.person;
    const id = as.origin?.conversation;
    switch (name) {
      case "__png":
        return id !== undefined ? draw(as, input) : invalid;
      case "__feedback":
        return id !== undefined
          ? { ok: true, result: await site.feedback.rated(personKey(email), id) }
          : invalid;
      case "__rate":
        if (id === undefined || !Value.Check(Rating, input)) {
          return invalid;
        }
        await saveRating(site.feedback, email, { conversation: id, answer: input.answer }, input);
        return { ok: true, result: null };
      default:
        return supportOperation(as, name, input);
    }
  };
}
