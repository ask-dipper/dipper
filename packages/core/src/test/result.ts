import { Value } from "typebox/value";
import type { Static, TSchema } from "typebox";
import type { Envelope } from "../command.ts";

export function answer<S extends TSchema>(schema: S, response: Envelope): Static<S> {
  if (!response.ok) {
    throw new Error(response.error.message);
  }
  if (!Value.Check(schema, response.result)) {
    throw new Error("The answer doesn't match its output schema.");
  }
  return response.result;
}
