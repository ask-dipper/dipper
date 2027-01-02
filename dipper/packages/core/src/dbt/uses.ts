// What reads a dbt model (concept/data-stack.md#changing-dbt-models): other models in the client's
// project, through ref(), snapshots that watch it, through ref(), and cubes, through their table. A
// preview names the models and cubes, and a remove is refused while anything does.
import { basename } from "node:path";
import { cubesOn } from "../model/reads.ts";
import { fileTexts, projectFiles, SQL } from "../marts/dbt.ts";
import { withoutComments } from "../marts/feeds.ts";
import { readModel } from "../model/model.ts";
import { snapshotsReading } from "./snapshot-files.ts";
import { stripComments, TAGS } from "./sql.ts";

/** The models, snapshots, and cubes that read a model, each by name. */
export interface Readers {
  readonly models: readonly string[];
  readonly snapshots: readonly string[];
  readonly cubes: readonly string[];
}

/**
 * Whether the SQL names the model with ref('model') or ref('package', 'model'), each also with
 * keyword arguments such as version=1 or a trailing comma. Each Jinja tag counts by itself too:
 * dbt renders one in an SQL comment, as in "-- depends_on: {{ ref('model') }}".
 */
function refers(sql: string, model: string): boolean {
  const name = `['"]${model}['"]`;
  const keywords = String.raw`(?:\s*,\s*\w+\s*=[^)]*)?`;
  const ref = new RegExp(
    String.raw`\bref\s*\(\s*(?:['"][^'"]+['"]\s*,\s*)?${name}${keywords}\s*,?\s*\)`,
  );
  const tags = stripComments(sql, []).match(TAGS) ?? [];
  return [sql, ...tags].some((text) => ref.test(withoutComments(text)));
}

/** Every model, snapshot, and cube in the client repo that reads the model, by name. */
export async function readersOf(repoDir: string, model: string): Promise<Readers> {
  const [{ files }, cubes, snapshots] = await Promise.all([
    projectFiles(repoDir),
    readModel(repoDir),
    snapshotsReading(repoDir, (text) => refers(text, model)),
  ]);
  const others = files.filter((file) => basename(file) !== `${model}.sql`);
  const sql = await fileTexts(repoDir, others, SQL);
  return {
    models: sql
      .filter(({ text }) => refers(text, model))
      .map(({ file }) => basename(file, ".sql"))
      .sort(),
    snapshots,
    cubes: cubesOn(cubes, model).map(({ name }) => name),
  };
}

/** Whether anything reads the model. */
export function isRead({ models, snapshots, cubes }: Readers): boolean {
  return models.length > 0 || snapshots.length > 0 || cubes.length > 0;
}

/** The readers in a sentence, such as "the models fct_sales and the cubes refunds". */
export function namedReaders({ models, snapshots, cubes }: Readers): string {
  const named = [
    ...(models.length === 0 ? [] : [`the models ${models.join(", ")}`]),
    ...(snapshots.length === 0 ? [] : [`the snapshots ${snapshots.join(", ")}`]),
    ...(cubes.length === 0 ? [] : [`the cubes ${cubes.join(", ")}`]),
  ];
  return named.join(" and ");
}
