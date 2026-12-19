import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { parse, YAMLParseError } from "yaml";
import { describeErrors } from "./schema/describe.ts";

/** Markdown with YAML front matter: captures the header and the remaining body. */
export const MARKDOWN_PARTS = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

/** A checked value, or every problem that kept it from passing. */
export type Checked<T> = { readonly value: T } | { readonly problems: readonly string[] };

/**
 * Parses YAML text and checks it against a schema, returning the problems instead of throwing, so
 * validation can report every file's problems at once. An empty file reads as `empty` when given.
 */
export function checkYaml<const T extends TSchema>(
  schema: T,
  text: string,
  empty?: Static<T>,
): Checked<Static<T>> {
  let value: unknown;
  try {
    value = parse(text) ?? empty;
  } catch (error) {
    if (error instanceof YAMLParseError) {
      return { problems: [error.message] };
    }
    throw error;
  }
  return Value.Check(schema, value) ? { value } : { problems: [describeErrors(schema, value)] };
}

/** Adds the problems a schema can't show, listed by `problemsOf`, to a value that passed it. */
export function withProblems<T>(
  checked: Checked<T>,
  problemsOf: (value: T) => string[],
): Checked<T> {
  if ("problems" in checked) {
    return checked;
  }
  const problems = problemsOf(checked.value);
  return problems.length === 0 ? checked : { problems };
}

/** Parses a YAML file's text and checks it against a schema. Throws an error naming the file. */
export function parseYaml<const T extends TSchema>(
  schema: T,
  text: string,
  file: string,
): Static<T> {
  const checked = checkYaml(schema, text);
  if ("problems" in checked) {
    throw new Error(`${file} is invalid: ${checked.problems.join("; ")}`);
  }
  return checked.value;
}
