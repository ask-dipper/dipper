// Keeping a thumbs up or down (concept/chat.md#feedback). What is kept names the conversation and
// the answer, with the person's comment, and none of the conversation's words.
import Type, { type Static } from "typebox";
import { personKey } from "../access/person.ts";
import { Rating, type FeedbackStore } from "./feedback.ts";

export const NewRating = Type.Object({
  rating: Rating,
  comment: Type.Optional(Type.String({ maxLength: 2000 })),
});

export async function saveRating(
  feedback: Pick<FeedbackStore, "rate">,
  email: string,
  { conversation, answer }: { readonly conversation: string; readonly answer: number },
  { rating, comment = "" }: Static<typeof NewRating>,
): Promise<void> {
  const words = comment.trim();
  await feedback.rate({
    at: new Date().toISOString(),
    person: personKey(email),
    conversation,
    answer,
    rating,
    comment: words === "" ? null : words,
  });
}
