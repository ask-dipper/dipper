import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { ifRefused } from "../errors.ts";
import { readMartTables, readRelations, type Mart, type MartTables } from "../marts/dbt.ts";
import { WarehouseInput } from "./warehouse-input.ts";
import type { ModelCube } from "./model.ts";

const Relation = Type.Object({ table: Type.String(), columns: WarehouseInput.properties.columns });
export type Relation = Static<typeof Relation>;
const WarehouseMeta = Type.Object({
  warehouse: Type.Object({
    table: Type.Optional(Type.String()),
    tables: Type.Optional(Type.Array(Type.String())),
    sql: Type.Optional(Type.Literal(true)),
    columns: WarehouseInput.properties.columns,
    lookups: Type.Array(Relation),
  }),
});
export type WarehouseRoot = Static<typeof WarehouseMeta>["warehouse"];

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
  const { table, columns, lookups } = cube.meta.warehouse;
  const name = table !== undefined && table !== "" ? table.split(".").at(-1) : undefined;
  const file = `model/cubes/${cube.name}.yml`;
  return [{ name: name ?? cube.name, columns }, ...lookups].map((relation) =>
    relationMart(relation, file),
  );
}

/** Only the absence of a dbt project is optional. Malformed metadata still fails closed. */
export async function optionalMarts(repoDir: string): Promise<Mart[]> {
  return readRelations(repoDir).catch(ifRefused<Mart[]>([], "not_found"));
}

/** A warehouse table can be named without a dbt project. */
export async function optionalMartTables(repoDir: string): Promise<MartTables> {
  return readMartTables(repoDir).catch(
    ifRefused<MartTables>({ marts: [], schemas: new Map() }, "not_found"),
  );
}
