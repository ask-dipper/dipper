// What a surface with no form of its own, the CLI, needs to ask for a source's key: which key the
// input asks for, and the form source.key.form answers with.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { KeyForm } from "./schemas.ts";

const Named = Type.Object({ source: Type.String(), connection: Type.Optional(Type.String()) });
export type KeyRequest = Static<typeof Named>;

/** The key to ask for, or undefined for an input that holds one already or names no source. */
export function keyRequestOf(input: unknown): KeyRequest | undefined {
  if (!Value.Check(Named, input) || "values" in input) {
    return undefined;
  }
  const { source, connection } = input;
  return { source, ...(connection === undefined ? {} : { connection }) };
}

/** source.key.form's result. */
export const parseKeyForm = (result: unknown): KeyForm => Value.Parse(KeyForm, result);
