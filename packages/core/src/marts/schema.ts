// The schema dbt builds a model in, as far as the project's files name it: the model's own
// config(schema=...), or else the most specific +schema in dbt_project.yml for its folder. Dipper
// names a new cube's table from it (concept/metrics.md#adding-a-cube). A schema Jinja decides is
// unknown, and so is the target's default: neither can be read from the files.
import Type from "typebox";
import { Value } from "typebox/value";

const Tree = Type.Record(Type.String(), Type.Unknown());

/** What of dbt_project.yml the schema is read from. */
export interface SchemaProject {
  /** The project's name, under which dbt_project.yml configures its own models. */
  readonly name?: string;
  readonly models?: unknown;
}

const CONFIG = /\bconfig\s*\([^)]*?\bschema\s*=\s*(['"])([^'"]+)\1/s;

/** The schema at one level of the config tree: the outer one unless it sets its own. */
function schemaAt(level: unknown, outer: string | undefined): string | undefined {
  const value = Value.Check(Tree, level) ? (level["+schema"] ?? level["schema"]) : undefined;
  if (typeof value !== "string") {
    return outer;
  }
  return value.includes("{{") ? undefined : value;
}

/** The most specific schema dbt_project.yml sets along the model's path. */
function projectSchema(project: SchemaProject, path: readonly string[]): string | undefined {
  let level = Value.Check(Tree, project.models) ? project.models[project.name ?? ""] : undefined;
  let schema = schemaAt(level, undefined);
  for (const step of path) {
    level = Value.Check(Tree, level) ? level[step] : undefined;
    schema = schemaAt(level, schema);
  }
  return schema;
}

/**
 * The model's schema: the one its SQL's config() names, or else dbt_project.yml's for the folders
 * and name in `path`, such as marts/utilities/dim_calendar. Undefined where neither names one.
 */
export function schemaOf(
  project: SchemaProject,
  path: readonly string[],
  sql: string,
): string | undefined {
  const configured = CONFIG.exec(sql)?.[2];
  return configured ?? projectSchema(project, path);
}
