// Refuses a Cube pre-aggregation (concept/metrics.md#changing-the-model). Dipper's stack runs no
// Cube Store, so every query one covers would fail. Cube still compiles the file, and queries it
// doesn't cover still run, so Cube's own check misses it.
import { CommandError } from "../errors.ts";
import { readModel, type ModelCube } from "../model/model.ts";
import type { FileReport } from "../repo/files.ts";

/** What is wrong with a cube that holds pre-aggregations, by either name Cube reads them by. */
function problemOf(cube: ModelCube): string[] {
  const held = cube.pre_aggregations ?? cube.preAggregations;
  return held === undefined || held === null || (Array.isArray(held) && held.length === 0)
    ? []
    : [
        `${cube.name} has pre-aggregations, which Dipper doesn't support: every query one covers would fail. Take them out. To make a slow question fast, build a summary table in dbt and add a cube on it.`,
      ];
}

/** Throws when a cube in a drafted file holds pre-aggregations. */
export function refusePreAggregations(cubes: readonly ModelCube[]): void {
  const problems = cubes.flatMap(problemOf);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
}

/** For `dipper validate`: each model file that holds pre-aggregations. */
export async function preAggregationReports(repoDir: string): Promise<FileReport[]> {
  try {
    const model = await readModel(repoDir);
    return model.flatMap(({ file, cube }) => {
      const problems = problemOf(cube);
      return problems.length === 0 ? [] : [{ file, problems }];
    });
  } catch (error) {
    // A model Dipper can't read has its own problems to report first.
    if (error instanceof CommandError) {
      return [];
    }
    throw error;
  }
}
