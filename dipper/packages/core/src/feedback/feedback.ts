// Feedback on the agent's answers (concept/chat.md#feedback): a thumbs up or down on one answer,
// with an optional comment. It points at the conversation and holds none of its words, which stay
// with the conversation itself (concept/measurement.md#reading-conversations).
import Type, { type Static } from "typebox";
import { instant, rowsOf, type Sql } from "../db/sql.ts";

export const Rating = Type.Union([Type.Literal("up"), Type.Literal("down")]);
export type Rating = Static<typeof Rating>;

/** An answer the person rated: its place among the conversation's answers, from 0. */
export const Rated = Type.Object({ answer: Type.Integer({ minimum: 0 }), rating: Rating });
export type Rated = Static<typeof Rated>;

const Feedback = Type.Object({
  ...Rated.properties,
  /** When it was sent, as an ISO 8601 instant. */
  at: Type.String(),
  /** Who sent it, as the usage ledger keeps a person (personKey). */
  person: Type.String(),
  conversation: Type.String(),
  comment: Type.Union([Type.String(), Type.Null()]),
});
export type Feedback = Static<typeof Feedback>;

/** The feedback tables: Postgres on a stack (sqlFeedback), or memory where there is none. */
export interface FeedbackStore {
  /** Keeps the rating. A later one of the same answer by the same person takes its place. */
  readonly rate: (feedback: Feedback) => Promise<void>;
  /** The person's ratings in the conversation, in the answers' order. */
  readonly rated: (person: string, conversation: string) => Promise<Rated[]>;
  /** The review list (concept/chat.md#feedback): the ratings sent at or after the instant, oldest first. */
  readonly review: (since: string) => Promise<Feedback[]>;
}

const RATE = `INSERT INTO chat_feedback (person, conversation, answer, rating, comment, at)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT (person, conversation, answer) DO UPDATE
    SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, at = EXCLUDED.at`;

const RATED = `SELECT answer, rating FROM chat_feedback
  WHERE person = $1 AND conversation = $2
  ORDER BY answer`;

const RATINGS = `SELECT person, conversation, answer, rating, comment, ${instant("at")} AS at
  FROM chat_feedback WHERE at >= $1 ORDER BY at, person, conversation, answer`;

/** Feedback in Postgres. */
export function sqlFeedback(sql: Sql): FeedbackStore {
  return {
    rate: async ({ person, conversation, answer, rating, comment, at }) => {
      await sql.query(RATE, [person, conversation, answer, rating, comment, at]);
    },
    rated: async (person, conversation) =>
      rowsOf(Rated, (await sql.query(RATED, [person, conversation])).rows),
    review: async (since) => rowsOf(Feedback, (await sql.query(RATINGS, [since])).rows),
  };
}

const oldestFirst = (items: readonly Feedback[], since: string): Feedback[] =>
  items
    .filter(({ at }) => Date.parse(at) >= Date.parse(since))
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));

/** Feedback in memory. `all` is every rating it holds, for tests to read. */
export function memoryFeedback(): FeedbackStore & { readonly all: () => readonly Feedback[] } {
  let kept: Feedback[] = [];
  const same = (a: Feedback, b: Feedback): boolean =>
    a.person === b.person && a.conversation === b.conversation && a.answer === b.answer;
  return {
    all: () => kept,
    rate: async (feedback) => {
      kept = [...kept.filter((each) => !same(each, feedback)), feedback];
      return Promise.resolve();
    },
    rated: async (person, conversation) =>
      Promise.resolve(
        kept
          .filter((each) => each.person === person && each.conversation === conversation)
          .map(({ answer, rating }) => ({ answer, rating }))
          .toSorted((a, b) => a.answer - b.answer),
      ),
    review: async (since) => Promise.resolve(oldestFirst(kept, since)),
  };
}
