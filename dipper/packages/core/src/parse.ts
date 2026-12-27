import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { parse, YAMLParseError } from "yaml";
import { describeErrors } from "./schema/describe.ts";

/** Markdown with YAML front matter: captures the header and the remaining body. */
export const MARKDOWN_PARTS = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

/** A checked value, or every problem that kept it from passing. */
export type Checked<T> = { readonly value: T } | { readonly problems: readonly string[] };

/** Whether Git left a merge conflict in the text. */
export const hasConflictMarkers = (text: string): boolean => /^(?:<{7}|>{7})(?: |$)/mu.test(text);

/** Parses YAML text, returning the problem instead of throwing. An empty file's value is null. */
export function readYaml(text: string): Checked<unknown> {
  try {
    return { value: parse(text) };
  } catch (error) {
    if (error instanceof YAMLParseError) {
      return { problems: [error.message] };
    }
    // The parser throws this for an alias with no anchor, and says nothing of where it is.
    if (error instanceof ReferenceError) {
      return { problems: [error.message] };
    }
    throw error;
  }
}

/** Checks YAML readYaml has parsed against a schema. An empty file reads as `empty` when given. */
export function checkRead<const T extends TSchema>(
  schema: T,
  read: Checked<unknown>,
  empty?: Static<T>,
): Checked<Static<T>> {
  if ("problems" in read) {
    return read;
  }
  const value = read.value ?? empty;
  return Value.Check(schema, value) ? { value } : { problems: [describeErrors(schema, value)] };
}

/**
 * Parses YAML text and checks it against a schema, returning the problems instead of throwing, so
 * validation can report every file's problems at once. An empty file reads as `empty` when given.
 */
export function checkYaml<const T extends TSchema>(
  schema: T,
  text: string,
  empty?: Static<T>,
): Checked<Static<T>> {
  return checkRead(schema, readYaml(text), empty);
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
