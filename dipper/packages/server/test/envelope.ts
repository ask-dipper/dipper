// Reads what a command answered, for tests that run commands directly.
import type { Envelope } from "@dipper/core";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";

/** The command's result, or an error quoting its envelope when it failed or has another shape. */
export function resultOf<T extends TSchema>(schema: T, envelope: Envelope): Static<T> {
  if (!envelope.ok || !Value.Check(schema, envelope.result)) {
    throw new Error(`The command didn't answer as expected: ${JSON.stringify(envelope)}`);
  }
  return envelope.result;
}
