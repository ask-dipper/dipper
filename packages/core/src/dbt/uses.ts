// What reads a dbt model (concept/data-stack.md#changing-dbt-models): other models in the client's
// project, through ref(), and cubes, through their table. A preview names them, and a remove is
// refused while any does.
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { cubesOn } from "../cubes/reads.ts";
import { projectFiles } from "../marts/dbt.ts";
import { withoutComments } from "../marts/feeds.ts";
import { readModel } from "../model/model.ts";

/** The models and cubes that read a model, each by name. */
export interface Readers {
  readonly models: readonly string[];
  readonly cubes: readonly string[];
}

/** Whether the SQL names the model with ref('model') or ref('package', 'model'). */
function refers(sql: string, model: string): boolean {
  const name = `['"]${model}['"]`;
  return new RegExp(String.raw`\bref\(\s*(?:['"][^'"]+['"]\s*,\s*)?${name}\s*\)`).test(
    withoutComments(sql),
  );
}

/** Every model and cube in the client repo that reads the model, by name. */
export async function readersOf(repoDir: string, model: string): Promise<Readers> {
  const [{ files }, cubes] = await Promise.all([projectFiles(repoDir), readModel(repoDir)]);
  const sql = files.filter((file) => file.endsWith(".sql") && basename(file) !== `${model}.sql`);
  const reading = await Promise.all(
    sql.map(async (file) =>
      refers(await readFile(join(repoDir, file), "utf8"), model) ? [file] : [],
    ),
  );
  return {
    models: reading
      .flat()
      .map((file) => basename(file, ".sql"))
      .sort(),
    cubes: cubesOn(cubes, model).map(({ name }) => name),
  };
}

/** The readers in a sentence, such as "the models fct_sales and the cubes refunds". */
export function namedReaders({ models, cubes }: Readers): string {
  const named = [
    ...(models.length === 0 ? [] : [`the models ${models.join(", ")}`]),
    ...(cubes.length === 0 ? [] : [`the cubes ${cubes.join(", ")}`]),
  ];
  return named.join(" and ");
}
