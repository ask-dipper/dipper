import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { readRelations, type Mart } from "../marts/dbt.ts";
import { WarehouseInput } from "./warehouse-input.ts";
import type { ModelCube } from "./model.ts";

const Relation = Type.Object({ table: Type.String(), columns: WarehouseInput.properties.columns });
export type Relation = Static<typeof Relation>;
export interface WarehouseRoot {
  readonly table?: string;
  readonly tables?: readonly string[];
  readonly sql?: true;
  readonly columns: Relation["columns"];
  readonly lookups: Relation[];
}

const WarehouseMeta = Type.Object({
  warehouse: Type.Object({
    table: Type.Optional(Type.String()),
    tables: Type.Optional(Type.Array(Type.String())),
    sql: Type.Optional(Type.Literal(true)),
    columns: WarehouseInput.properties.columns,
    lookups: Type.Array(Relation),
  }),
});

export function relationMart(
  { table, name, columns }: { table?: string; name?: string; columns: Relation["columns"] },
  file: string,
): Mart {
  return {
    name: name ?? table?.split(".").at(-1) ?? "",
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

export function warehouseTables(cube: ModelCube): string[] {
  if (!Value.Check(WarehouseMeta, cube.meta)) {
    return [];
  }
  const { table, tables } = cube.meta.warehouse;
  if (table !== undefined && table !== "") {
    return [table];
  }
  return [...(tables ?? [])];
}

/** The approved columns stay with the cube. Never give unrelated tables the same contract. */
export function warehouseMarts(cube: ModelCube): Mart[] {
  if (!Value.Check(WarehouseMeta, cube.meta)) {
    return [];
  }
  const { warehouse } = cube.meta;
  const baseName =
    (warehouse.table !== undefined && warehouse.table !== ""
      ? warehouse.table.split(".").at(-1)
      : undefined) ?? cube.name;
  return [
    relationMart(
      {
        ...(warehouse.table === undefined ? {} : { table: warehouse.table }),
        name: baseName,
        columns: warehouse.columns,
      },
      `model/cubes/${cube.name}.yml`,
    ),
    ...warehouse.lookups.map((relation) => relationMart(relation, `model/cubes/${cube.name}.yml`)),
  ];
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
