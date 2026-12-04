// How the files that read Dagster's replies ask it a question. client.ts holds the one function
// that calls Dagster and hands it to them.
import type { Static, TSchema } from "typebox";

/** Asks Dagster one question and reads its reply as the schema says. */
export type Ask = <T extends TSchema>(
  question: { query: string; variables?: unknown; signal: AbortSignal | undefined },
  schema: T,
) => Promise<Static<T>>;
