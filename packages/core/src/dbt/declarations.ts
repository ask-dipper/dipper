// Generated dbt source declarations have a narrow block layout. A mixed or
// hand-edited file must go through the YAML parser as a whole.
import Type, { type Static, type TSchema } from "typebox";
import { Compile } from "typebox/compile";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { nativeBinding } from "../native/file.ts";
import { checkYaml, type Checked } from "../parse.ts";

const binding = Compile(
  Type.Object({ sourceDeclarations: Type.Function([Type.String()], Type.Unknown()) }),
);

function declarations(text: string): unknown {
  if (text.length < 8192 || !text.includes("\nsources:")) {
    return undefined;
  }
  const addon = nativeBinding();
  const result = binding.Check(addon) ? addon.sourceDeclarations(text) : undefined;
  return typeof result === "string" ? JSON.parse(result) : undefined;
}

/** For callers which validate the result and propagate YAML errors. */
export function parseDbtFile(text: string): unknown {
  return declarations(text) ?? parse(text);
}

/** Use the same schema, including each reader's own diagnostics and empty-file rules. */
export function checkDbtFile<const T extends TSchema>(
  schema: T,
  text: string,
  empty: Static<T>,
): Checked<Static<T>> {
  const value = declarations(text);
  return value !== undefined && Value.Check(schema, value)
    ? { value }
    : checkYaml(schema, text, empty);
}
