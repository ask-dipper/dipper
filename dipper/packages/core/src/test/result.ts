import { Value } from "typebox/value";
import type { Static, TSchema } from "typebox";
import { resultOf, type Envelope } from "../kernel/command.ts";

export function answer<S extends TSchema>(schema: S, response: Envelope): Static<S> {
  const result = resultOf(response);
  if (!Value.Check(schema, result)) {
    throw new Error("The answer doesn't match its output schema.");
  }
  return result;
}
