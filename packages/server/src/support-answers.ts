// A developer's conversation lives on their Mac. Only the chart selected for
// download crosses this boundary, for the duration of one authenticated render.
import { randomUUID } from "node:crypto";
import { supportOperation } from "@dipper/agent";
import { ShownAnswer } from "@dipper/agent/browser";
import { failure, personKey, type Context } from "@dipper/core";
import type { Router } from "express";
import Type from "typebox";
import { Value } from "typebox/value";
import { NewRating, renderAllowed, renderAnswer, saveRating, type AnswerSite } from "./chat.ts";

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
      !renderAllowed(person.scope, request)
    ) {
      response
        .status(403)
        .json(failure("forbidden", "Only the chart renderer can read this answer."));
      return;
    }
    response.json({ ok: true, result: item.answer });
  });
  return async (email: string, input: unknown) => {
    if (!Value.Check(Drawing, input)) {
      return invalid;
    }
    if (site.renderToken === undefined || site.pagesUrl === undefined) {
      return failure("not_set_up", "This workspace cannot render chart downloads.");
    }
    const id = `pi-${randomUUID()}`;
    pending.set(id, { email, answer: input.answer });
    try {
      return { ok: true, result: await renderAnswer(site, { owner: email }, id, "answer") };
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
        return id !== undefined ? draw(email, input) : invalid;
      case "__feedback":
        return id !== undefined
          ? { ok: true, result: await site.feedback.rated(personKey(email), id) }
          : invalid;
      case "__rate":
        if (id === undefined || !Value.Check(Rating, input)) {
          return invalid;
        }
        await saveRating(site.feedback, email, id, input.answer, input);
        return { ok: true, result: null };
      default:
        return supportOperation(as, name, input);
    }
  };
}
