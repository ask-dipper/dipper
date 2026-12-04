// feedback-review (concept/chat.md#feedback): the stack's review list as text. It isn't a command
// in the registry, so only the CLI runs it. It prints each rating with its comment and each gap
// the agent reported, and names the conversation without any of its words
// (concept/measurement.md#reading-conversations).
import type { Feedback, Gap, Review } from "./feedback.ts";

/** An instant to the minute, in UTC. */
const minute = (at: string): string => `${at.slice(0, 10)} ${at.slice(11, 16)}`;

function ratingLines({ at, rating, person, conversation, answer, comment }: Feedback): string[] {
  const line = `  ${minute(at)}  ${rating.padEnd(4)}  ${person}  conversation ${conversation}, answer ${String(answer + 1)}`;
  return comment === null ? [line] : [line, `    ${JSON.stringify(comment)}`];
}

const gapLines = ({ at, person, conversation, missing }: Gap): string[] => [
  `  ${minute(at)}  gap   ${person}  conversation ${conversation}`,
  `    ${missing}`,
];

/** The instant a review of the last `days` days starts at. */
export const reviewSince = (days: number, now: Date): string =>
  new Date(now.getTime() - days * 86_400_000).toISOString();

/** The review list as one report: the ratings, then the questions the agent couldn't answer. */
export function reviewText({ ratings, gaps }: Review, since: string): string {
  const lines = [...ratings.flatMap(ratingLines), ...gaps.flatMap(gapLines)];
  return [
    `Feedback since ${minute(since)} (UTC), from the review list.`,
    ...(lines.length === 0 ? ["  Nothing to review."] : lines),
  ].join("\n");
}
