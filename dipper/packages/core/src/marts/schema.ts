// The schema dbt builds a model in, as far as the project's files name it: the model's own
// config(schema=...), or else the most specific +schema in dbt_project.yml for its folder. Dipper
// names a new cube's table from it (concept/metrics.md#adding-a-cube). A schema Jinja decides is
// unknown, and so is the target's default: neither can be read from the files. How dbt stores a
// model, config(materialized=...), is read the same way.
import { isRecord } from "../json.ts";

/** What of dbt_project.yml the schema is read from. */
export interface SchemaProject {
  /** The project's name, under which dbt_project.yml configures its own models. */
  readonly name?: string;
  readonly models?: unknown;
}

/** Each setting read, and how a model's own config() names it. */
const IN_SQL = {
  schema: /\bschema\s*=\s*(['"])([^'"]+)\1/s,
  materialized: /\bmaterialized\s*=\s*(['"])([^'"]+)\1/s,
  incremental_strategy: /\bincremental_strategy\s*=\s*(['"])([^'"]+)\1/s,
} as const;
type Setting = keyof typeof IN_SQL;

/** A quoted string, a bracket, or what neither is. */
const PIECE = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[()]|[^'"()]+|['"]/gs;

/** What the model's config() holds, calls such as my_hook() included. */
function configCall(sql: string): string | undefined {
  const start = /\bconfig\s*\(/.exec(sql);
  if (start === null) {
    return undefined;
  }
  let depth = 1;
  let call = "";
  for (const [piece] of sql.slice(start.index + start[0].length).matchAll(PIECE)) {
    depth += piece === "(" ? 1 : piece === ")" ? -1 : 0;
    if (depth === 0) {
      break;
    }
    call += piece;
  }
  return call;
}

/** The setting at one level of the config tree: the outer one unless it sets its own. */
function settingAt(
  level: unknown,
  setting: Setting,
  outer: string | undefined,
): string | undefined {
  const value = isRecord(level) ? (level[`+${setting}`] ?? level[setting]) : undefined;
  if (typeof value !== "string") {
    return outer;
  }
  return value.includes("{{") ? undefined : value;
}

/** The most specific value dbt_project.yml sets along the model's path. */
function projectSetting(
  project: SchemaProject,
  path: readonly string[],
  setting: Setting,
): string | undefined {
  let level = isRecord(project.models) ? project.models[project.name ?? ""] : undefined;
  let value = settingAt(level, setting, undefined);
  for (const step of path) {
    level = isRecord(level) ? level[step] : undefined;
    value = settingAt(level, setting, value);
  }
  return value;
}

/**
 * The model's setting: the one its SQL's config() names, or else dbt_project.yml's for the folders
 * and name in `path`, such as marts/utilities/dim_calendar. Undefined where neither names one.
 */
const settingOf = (
  setting: Setting,
  project: SchemaProject,
  path: readonly string[],
  sql: string,
): string | undefined =>
  IN_SQL[setting].exec(configCall(sql) ?? "")?.[2] ?? projectSetting(project, path, setting);

export const schemaOf = (
  project: SchemaProject,
  path: readonly string[],
  sql: string,
): string | undefined => settingOf("schema", project, path, sql);

/** A model's own config() that sets it in a way only dbt can read, as with a variable. */
const setByJinja = (call: string, setting: Setting): boolean =>
  !IN_SQL[setting].test(call) &&
  (new RegExp(String.raw`\b${setting}\b`, "u").test(call) || /^\s*[{*]/u.test(call));

/**
 * How dbt stores a model: table, incremental, view, or microbatch for an incremental one built by
 * batches of time. Its SQL's config() wins over the `config` its YAML gives, and that over
 * dbt_project.yml, as in dbt. Undefined where none says, or where only dbt can tell.
 */
export function storedAs(
  project: SchemaProject,
  { path, sql, yaml }: { path: readonly string[]; sql: string; yaml?: unknown },
): string | undefined {
  const call = configCall(sql) ?? "";
  const find = (setting: Setting) =>
    IN_SQL[setting].exec(call)?.[2] ??
    settingAt(yaml, setting, projectSetting(project, path, setting));
  if (setByJinja(call, "materialized")) {
    return undefined;
  }
  const stored = find("materialized");
  if (stored !== "incremental") {
    return stored;
  }
  if (setByJinja(call, "incremental_strategy")) {
    return undefined;
  }
  return find("incremental_strategy") === "microbatch" ? "microbatch" : stored;
}
