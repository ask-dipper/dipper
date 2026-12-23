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

/**
 * A question the agent couldn't answer with the Cube model. `missing` is the agent's own words for
 * what the Cube model lacks, never the person's.
 */
const Gap = Type.Object({
  at: Type.String(),
  /** Whose conversation it was, as personKey. */
  person: Type.String(),
  conversation: Type.String(),
  /** The agent's tool call that reported it, so a call run again is kept once. */
  call: Type.String(),
  missing: Type.String(),
});
export type Gap = Static<typeof Gap>;

/** The review list (concept/chat.md#feedback): ratings and gaps, oldest first. */
export interface Review {
  readonly ratings: readonly Feedback[];
  readonly gaps: readonly Gap[];
}

/** The feedback tables: Postgres on a stack (sqlFeedback), or memory where there is none. */
export interface FeedbackStore {
  /** Keeps the rating. A later one of the same answer by the same person takes its place. */
  readonly rate: (feedback: Feedback) => Promise<void>;
  /** The person's ratings in the conversation, in the answers' order. */
  readonly rated: (person: string, conversation: string) => Promise<Rated[]>;
  /** Keeps the gap. The same call's gap again changes nothing. */
  readonly reportGap: (gap: Gap) => Promise<void>;
  /** The ratings and gaps sent at or after the instant. */
  readonly review: (since: string) => Promise<Review>;
}

const RATE = `INSERT INTO chat_feedback (person, conversation, answer, rating, comment, at)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT (person, conversation, answer) DO UPDATE
    SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, at = EXCLUDED.at`;

const RATED = `SELECT answer, rating FROM chat_feedback
  WHERE person = $1 AND conversation = $2
  ORDER BY answer`;

const GAP = `INSERT INTO chat_gap (conversation, call, person, missing, at)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (conversation, call) DO NOTHING`;

const RATINGS = `SELECT person, conversation, answer, rating, comment, ${instant("at")} AS at
  FROM chat_feedback WHERE at >= $1 ORDER BY at, person, conversation, answer`;
const GAPS = `SELECT person, conversation, call, missing, ${instant("at")} AS at
  FROM chat_gap WHERE at >= $1 ORDER BY at, conversation, call`;

/** Feedback in Postgres. */
export function sqlFeedback(sql: Sql): FeedbackStore {
  return {
    rate: async ({ person, conversation, answer, rating, comment, at }) => {
      await sql.query(RATE, [person, conversation, answer, rating, comment, at]);
    },
    rated: async (person, conversation) =>
      rowsOf(Rated, (await sql.query(RATED, [person, conversation])).rows),
    reportGap: async ({ conversation, call, person, missing, at }) => {
      await sql.query(GAP, [conversation, call, person, missing, at]);
    },
    review: async (since) => ({
      ratings: rowsOf(Feedback, (await sql.query(RATINGS, [since])).rows),
      gaps: rowsOf(Gap, (await sql.query(GAPS, [since])).rows),
    }),
  };
}

const oldestFirst = <T extends { readonly at: string }>(items: readonly T[], since: string): T[] =>
  items
    .filter(({ at }) => Date.parse(at) >= Date.parse(since))
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));

/** Feedback in memory. `all` is every rating it holds, for tests to read. */
export function memoryFeedback(): FeedbackStore & { readonly all: () => readonly Feedback[] } {
  let kept: Feedback[] = [];
  let gaps: Gap[] = [];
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
    reportGap: async (gap) => {
      const known = gaps.some(
        (each) => each.conversation === gap.conversation && each.call === gap.call,
      );
      gaps = known ? gaps : [...gaps, gap];
      return Promise.resolve();
    },
    review: async (since) =>
      Promise.resolve({ ratings: oldestFirst(kept, since), gaps: oldestFirst(gaps, since) }),
  };
}
