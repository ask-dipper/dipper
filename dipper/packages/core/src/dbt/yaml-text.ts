// The text a drafted YAML file may add: a model's, a snapshot's, or a seed's entry, and the project's
// own files (concept/data-stack.md#changing-dbt-models). dbt renders some of it as Jinja and puts
// some of it in a test's SQL, with the warehouse's write login, in a check's build too.
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { readYaml } from "../parse.ts";
import type { LiveFile } from "../repo/live-files.ts";
import { readExpression } from "./jinja.ts";

/** What a YAML file of the project holds. Throws invalid_file, naming the file, for broken YAML. */
export function yamlIn({ file, text }: Pick<LiveFile, "file" | "text">): unknown {
  const read = readYaml(text);
  if ("problems" in read) {
    throw new CommandError(
      "invalid_file",
      `${file} isn't YAML Dipper can read: ${read.problems.join(" ")}`,
    );
  }
  return read.value;
}

const Mapping = Type.Record(Type.String(), Type.Unknown());

interface Said {
  /** The keys that lead to the text. A list's places are left out, so moving an entry changes nothing. */
  readonly path: readonly string[];
  readonly text: string;
}

/** Every text a YAML value holds, its keys too, however deep. */
function textsIn(value: unknown, path: readonly string[] = []): Said[] {
  if (typeof value === "string") {
    return [{ path, text: value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((each) => textsIn(each, path));
  }
  return Value.Check(Mapping, value)
    ? Object.entries(value).flatMap(([key, inner]) => [
        { path, text: key },
        ...textsIn(inner, [...path, key]),
      ])
    : [];
}

/** Text dbt renders as Jinja: in braces, or a bare call it puts in braces itself. */
const RENDERED = /\{[{%#]|^\s*(?:env_var|ref|var|source|doc)\s*\(|\benv_var\b/u;

/** A bare ref() or source(), which only names a table, as a relationships test does. */
const namesTable = (text: string): boolean =>
  /^\s*(?:ref|source)\s*\(/u.test(text) && !("problem" in readExpression(text.trim()));

/** Whether the text is only read by people, so a semicolon in it ends no statement. */
const isProse = ({ path }: Said): boolean =>
  (path.at(-1) === "description" || path.includes("meta")) &&
  !path.includes("arguments") &&
  !path.includes("vars");

/**
 * Refuses text that is new in the file and could reach the warehouse as more than a value. dbt
 * renders a test's arguments with everything a macro can call, in a check's build too.
 */
export function textProblems(before: unknown, after: unknown): string[] {
  const kept = new Set(textsIn(before).map((said) => JSON.stringify(said)));
  const added = textsIn(after).filter((said) => !kept.has(JSON.stringify(said)));
  return [
    ...(added.some(({ text }) => RENDERED.test(text) && !namesTable(text))
      ? [
          "It adds or changes Jinja, which could run SQL or read an environment variable that may be a secret. Jinja already in the file can stay as it is, and a test can name a table with ref('model') or source('source', 'table').",
        ]
      : []),
    ...(added.some((said) => said.text.includes(";") && !isProse(said))
      ? ["Text outside a description must have no semicolon, since a test puts it in its SQL."]
      : []),
  ];
}

/** Refuses a YAML file, or one entry of it, that adds text textProblems finds a problem with. */
export function mustAddPlainText(file: string, before: unknown, after: unknown): void {
  const problems = textProblems(before, after);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", `${file} can't be drafted. ${problems.join(" ")}`);
  }
}
