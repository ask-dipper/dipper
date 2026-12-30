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
  schema: /\bconfig\s*\([^)]*?\bschema\s*=\s*(['"])([^'"]+)\1/s,
  materialized: /\bconfig\s*\([^)]*?\bmaterialized\s*=\s*(['"])([^'"]+)\1/s,
} as const;
type Setting = keyof typeof IN_SQL;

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
const settingOf =
  (setting: Setting) =>
  (project: SchemaProject, path: readonly string[], sql: string): string | undefined =>
    IN_SQL[setting].exec(sql)?.[2] ?? projectSetting(project, path, setting);

export const schemaOf = settingOf("schema");
export const materializedOf = settingOf("materialized");
