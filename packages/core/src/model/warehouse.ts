import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { readRelations, type Mart } from "../marts/dbt.ts";
import { WarehouseInput } from "./warehouse-input.ts";
import type { ModelCube } from "./model.ts";

const Relation = Type.Object({ table: Type.String(), columns: WarehouseInput.properties.columns });
export type Relation = Static<typeof Relation>;
const WarehouseMeta = Type.Object({
  warehouse: Type.Object({ ...Relation.properties, lookups: Type.Array(Relation) }),
});

export function relationMart({ table, columns }: Relation, file: string): Mart {
  return {
    name: table.split(".").at(-1) ?? "",
    file,
    layer: "mart",
    columns: columns.map(({ pii, ...column }) => ({
      ...column,
      unique: false,
      notNull: false,
      ...(pii ? { pii: true } : {}),
    })),
  };
}

export function warehouseTable(cube: ModelCube): string | undefined {
  return Value.Check(WarehouseMeta, cube.meta) ? cube.meta.warehouse.table : undefined;
}

/** The approved columns stay with the cube. Never give unrelated tables the same contract. */
export function warehouseMarts(cube: ModelCube): Mart[] {
  if (!Value.Check(WarehouseMeta, cube.meta)) {
    return [];
  }
  const { warehouse } = cube.meta;
  return [warehouse, ...warehouse.lookups].map((relation) =>
    relationMart(relation, `model/cubes/${cube.name}.yml`),
  );
}

/** Only the absence of a dbt project is optional. Malformed metadata still fails closed. */
export async function optionalMarts(repoDir: string): Promise<Mart[]> {
  try {
    return await readRelations(repoDir);
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_found") {
      return [];
    }
    throw error;
  }
}
