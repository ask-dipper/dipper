import { Value } from "typebox/value";
import type { Static, TSchema } from "typebox";
import type { Envelope } from "../command.ts";

/** What a command that must succeed returned. */
export function resultOf(response: Envelope): unknown {
  if (!response.ok) {
    throw new Error(response.error.message);
  }
  return response.result;
}

export function answer<S extends TSchema>(schema: S, response: Envelope): Static<S> {
  const result = resultOf(response);
  if (!Value.Check(schema, result)) {
    throw new Error("The answer doesn't match its output schema.");
  }
  return result;
}
