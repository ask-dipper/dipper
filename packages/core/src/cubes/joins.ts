// The joins the Data page shows (concept/interface.md#data-page). Cube's /meta doesn't say which
// cubes a cube joins, so they come from the model's YAML files.
import type { ModelCube } from "../model/model.ts";
import { relationshipOf } from "../model/relationship.ts";
import type { CubeJoin } from "./listed.ts";

/**
 * Each cube's joins, by the cube's name, to the cubes in `shown` alone, so a join never names a
 * cube only other groups can query. A join whose relationship Cube wouldn't read is left out.
 */
export function joinsOf(
  model: readonly ModelCube[],
  shown: ReadonlySet<string>,
): ReadonlyMap<string, CubeJoin[]> {
  return new Map(
    model.map((cube): [string, CubeJoin[]] => [
      cube.name,
      (cube.joins ?? []).flatMap(({ name, relationship }): CubeJoin[] => {
        const known = relationshipOf(relationship);
        return known === undefined || !shown.has(name) ? [] : [{ cube: name, relationship: known }];
      }),
    ]),
  );
}
