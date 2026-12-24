// What a draft of the dbt project's own files holds (concept/data-stack.md#the-projects-own-files):
// its macros, its tests, dbt_project.yml, and packages.yml. All of them share one draft, since one
// often needs another. dbt runs a macro with the warehouse's write login, in a check's build too,
// so a drafted file may only return SQL text: one that runs its own SQL, reads an environment
// variable, or decides where models are built is refused, on top of the person's own yes.
import { isDeepStrictEqual } from "node:util";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { parseDocument } from "yaml";
import { draftBody } from "../drafts/schemas.ts";
import { CommandError } from "../errors.ts";
import { readExpression } from "./jinja.ts";
import { readSql, statementsOf, stripComments } from "./sql.ts";
import { WRITING_MACRO } from "./writing-macros.ts";

/** The one draft every file of the project shares, which its check and scratch build go by. */
export const PROJECT_DRAFT = "dbt_project_files";

const PACKAGES = "transform/packages.yml";

export const ProjectFile = Type.String({
  maxLength: 200,
  pattern:
    "^transform/(dbt_project\\.yml|packages\\.yml|(macros|tests)/([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\\.(sql|yml|yaml))$",
  description:
    "The file's path in the client repo: transform/dbt_project.yml, transform/packages.yml, or a .sql or .yml file under transform/macros or transform/tests.",
});

const DraftedFile = Type.Object(
  {
    file: ProjectFile,
    /** What the published text was when the draft first changed the file. Unset for a new one. */
    base: Type.Optional(Type.String()),
    text: Type.String({ maxLength: 200_000 }),
  },
  { additionalProperties: false },
);

export const ProjectDraft = Type.Object(
  {
    description: Type.String(),
    files: Type.Array(DraftedFile, { minItems: 1, maxItems: 50 }),
  },
  { additionalProperties: false },
);
export type ProjectDraft = Static<typeof ProjectDraft>;

export const ProjectDraftBody = draftBody(ProjectDraft);
export type ProjectDraftBody = Static<typeof ProjectDraftBody>;

/** Jinja that reaches past SQL text: secrets, dbt's internals, and SQL run as the project loads. */
const REACHES =
  /\b(?:env_var|run_query|statement|load_result|adapter|modules|builtins|graph|context|getattr|sql_header|materialization|(?:pre|post)[-_]hook|on-run-(?:start|end))\b|\|\s*attr\b|\b(?:drop|create|truncate|alter|rename|grant|revoke|load|run|write)_\w+\s*\(/u;

/** dbt's own macros taken as a value, by which a name that isn't written out could be called. */
const DBT_AS_VALUE = /[=(,[~:|]\s*dbt\b(?!\s*\.)|\bdbt\s*[[|]/u;

/** Macros dbt looks up by name: where models are built, how they are named, and its own steps. */
const BUILT_IN =
  /\{%[-+]?\s*macro\s+(\w+__\w+|generate_(?:schema|alias|database)_name|ref|source|config|is_incremental|this|get_(?:create|replace|drop|rename|alter|insert|delete|merge|incremental|snapshot|intermediate|test|true|unit_test|where|limit|show|grant|revoke|dcl|empty|csv|assert|or_create|column|relation|catalog)\w*|(?:make|create|drop|rename|truncate|alter|load|run|reset|persist|refresh|snapshot|should|strategy|list|incremental_validate|build_snapshot|materialized_view|process_schema|sync_column|check_for_schema|scalar_function|function_execute)_\w+|post_snapshot|handle_existing_table|copy_grants|validate_sql|set_sql_header|collect_freshness\w*)\b/u;

/** A whole {{ config(...) }}, as a test states its own settings. */
const CONFIG_CALL = /\{\{-?\s*(config\([\s\S]*?\))\s*-?\}\}/gu;

/** Any other use of config but reading a setting, since a key put together in Jinja can hide a hook. */
const SETS_CONFIG = /\bconfig\b(?!\s*\.\s*(?:get|require)\b)/u;

/** Whether a macro sets config dbt acts on: a grant, or anything but plain values by name. */
const setsConfig = (plain: string): boolean =>
  SETS_CONFIG.test(
    plain.replace(CONFIG_CALL, (whole, call: string) =>
      "problem" in readExpression(call) || /\bgrants\b/u.test(call) ? whole : " ",
    ),
  );

/** What each Jinja tag holds, where quoted text can become SQL. */
const TAGS = /\{[{%][\s\S]*?[}%]\}/gu;

function macroProblems(text: string): string[] {
  const problems: string[] = [];
  const plain = stripComments(text, problems);
  const reaches = [WRITING_MACRO, REACHES, DBT_AS_VALUE]
    .map((pattern) => pattern.exec(plain)?.[0])
    .find((found) => found !== undefined);
  if (reaches !== undefined) {
    problems.push(
      `It uses ${reaches.trim()}. A macro drafted in Dipper returns SQL text only: it can't run SQL of its own, read an environment variable, or use dbt's internals, since a check would run it with the warehouse's write login.`,
    );
  }
  if (setsConfig(plain)) {
    problems.push(
      "It sets config. Only a {{ config(...) }} of plain values, with no grants, is allowed, since dbt runs hooks and grants with the warehouse's write login.",
    );
  }
  const named = BUILT_IN.exec(plain)?.[1];
  if (named !== undefined) {
    problems.push(
      `It defines ${named}, which dbt looks up by name to decide how or where every model is built. A check could then build over the tables people read.`,
    );
  }
  const inTags = (plain.match(TAGS) ?? []).some((tag) => tag.includes(";"));
  if (inTags || statementsOf(plain).includes(";")) {
    problems.push("The SQL must have no semicolon.");
  }
  return problems;
}

/** A test under tests/generic is a macro. Any other is one select, as a model's SQL is. */
function sqlProblems(file: string, text: string): string[] {
  if (file.startsWith("transform/tests/") && !file.startsWith("transform/tests/generic/")) {
    const read = readSql(text);
    return "problems" in read ? read.problems : [];
  }
  return macroProblems(text);
}

const Mapping = Type.Record(Type.String(), Type.Unknown());

function yamlOf(text: string): { value: unknown } | { problem: string } {
  const doc = parseDocument(text);
  const [error] = doc.errors;
  const value: unknown = error === undefined ? doc.toJS() : undefined;
  return error === undefined
    ? { value }
    : { problem: `It isn't YAML dbt can read: ${error.message}` };
}

/** Settings of dbt_project.yml that run SQL, share tables, or say which project, login, or database this is. */
const FROZEN = new Set([
  "name",
  "profile",
  "dispatch",
  "packages_install_path",
  "on_run_start",
  "on_run_end",
  "pre_hook",
  "post_hook",
  "sql_header",
  "grants",
  "database",
  "catalog",
  "query_comment",
  "target_path",
  "log_path",
  "clean_targets",
]);

/** Whether a key is a frozen setting. A folder of models may be called name, database, or catalog. */
function isFrozen(plain: string, inner: unknown, depth: number): boolean {
  const folder = Value.Check(Mapping, inner) && (plain === "database" || plain === "catalog");
  return FROZEN.has(plain) && !folder && (plain !== "name" || depth === 0);
}

/** Every frozen setting a YAML value holds, however deep and in lists too, by its path. */
function frozenIn(value: unknown, path: readonly string[] = []): Map<string, unknown> {
  if (Array.isArray(value)) {
    return new Map(value.flatMap((each, at) => [...frozenIn(each, [...path, String(at)])]));
  }
  if (!Value.Check(Mapping, value)) {
    return new Map();
  }
  return new Map(
    Object.entries(value).flatMap(([key, inner]): [string, unknown][] => {
      const at = [...path, key];
      const plain = key.replace(/^\+/u, "").replaceAll("-", "_");
      return isFrozen(plain, inner, path.length)
        ? [[at.join("."), inner]]
        : [...frozenIn(inner, at)];
    }),
  );
}

function projectProblems(before: unknown, after: unknown): string[] {
  const [was, now] = [frozenIn(before), frozenIn(after)];
  const changed = [...new Set([...was.keys(), ...now.keys()])].filter(
    (key) => !isDeepStrictEqual(was.get(key), now.get(key)),
  );
  return changed.length === 0
    ? []
    : [
        `It changes ${changed.join(", ")}. The project's name, profile, databases, and grants, and the SQL its hooks run, stay as they are, since a check would already use them on the live warehouse.`,
      ];
}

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
function textProblems(before: unknown, after: unknown): string[] {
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

const Packages = Type.Object({ packages: Type.Array(Type.Unknown()) });
/** A package from dbt's own hub at a version, which is how a new one is added. */
const HubPackage = Type.Object(
  {
    package: Type.String({ pattern: "^[A-Za-z0-9_-]+/[A-Za-z0-9_-]+$" }),
    version: Type.Union([Type.String(), Type.Array(Type.String())]),
  },
  { additionalProperties: false },
);

function packageProblems(before: unknown, after: unknown): string[] {
  if (!Value.Check(Packages, after)) {
    return ["It needs a list of packages."];
  }
  const kept = Value.Check(Packages, before) ? before.packages : [];
  const lost = kept.some(
    (each) =>
      !Value.Check(HubPackage, each) && !after.packages.some((one) => isDeepStrictEqual(one, each)),
  );
  const strange = after.packages.some(
    (each) => !Value.Check(HubPackage, each) && !kept.some((one) => isDeepStrictEqual(one, each)),
  );
  return lost || strange
    ? [
        "A package is added or changed by its name and version on dbt's hub. One from a folder or git, such as Dipper Connectors' own, stays as it is.",
      ]
    : [];
}

function yamlProblems(file: string, before: string | undefined, text: string): string[] {
  const after = yamlOf(text);
  if ("problem" in after) {
    return [after.problem];
  }
  const was = before === undefined ? undefined : yamlOf(before);
  const old = was !== undefined && "value" in was ? was.value : undefined;
  // dbt takes a model's properties, hooks included, from a .yml in any of the project's folders.
  const settings = file === PACKAGES ? packageProblems : projectProblems;
  return [...settings(old, after.value), ...textProblems(old, after.value)];
}

/** Refuses a file dbt couldn't be trusted to run, with every reason. */
export function mustBeSafe(file: string, before: string | undefined, text: string): void {
  const problems = file.endsWith(".sql")
    ? sqlProblems(file, text)
    : yamlProblems(file, before, text);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", `${file} can't be drafted. ${problems.join(" ")}`);
  }
}
