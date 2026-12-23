// How the files that read Dagster's replies ask it a question. client.ts holds the one function
// that calls Dagster and hands it to them.
import type { Static, TSchema } from "typebox";

/** One question for Dagster. */
export interface Question {
  readonly query: string;
  readonly variables?: unknown;
  readonly signal: AbortSignal | undefined;
  /** How long to wait for the reply, where Dagster needs longer than a listing takes. */
  readonly timeoutMs?: number;
}

/** Asks Dagster one question and reads the data it replies with as the schema says. */
export type Ask = <T extends TSchema>(question: Question, schema: T) => Promise<Static<T>>;
