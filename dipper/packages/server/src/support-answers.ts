// A developer's conversation lives on their Mac. Only the chart selected for
// download crosses this boundary, for the duration of one authenticated render.
import { supportOperation } from "@dipper/agent";
import { ShownAnswer } from "@dipper/agent/browser";
import {
  drawnAnswer,
  failure,
  NewRating,
  personKey,
  saveRating,
  type Context,
  type FeedbackStore,
} from "@dipper/core";
import type { Request } from "express";
import Type from "typebox";
import { Value } from "typebox/value";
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

async function draw(as: Context, input: unknown) {
  if (!Value.Check(Drawing, input)) {
    return invalid;
  }
  if (as.renderToken === undefined || as.webUrl === undefined) {
    return failure("not_set_up", "This workspace cannot render chart downloads.");
  }
  const base64 = (await drawnAnswer(as, input.answer)).toString("base64");
  return { ok: true, result: { filename: "answer.png", type: "image/png", base64 } };
}

export function supportAnswers(
  site: AnswerSite,
): (as: Context, name: string, input: unknown) => Promise<unknown> {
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
