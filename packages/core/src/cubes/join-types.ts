import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readTablesNamed } from "../sources/raw-read.ts";

export interface JoinTypes {
  readonly from: string;
  readonly to: string;
  readonly pairs: readonly { readonly column: string; readonly toColumn: string }[];
}

function tablePart(part: string, snowflake: boolean): string {
  const quoted = /^"((?:[^"]|"")*)"$/u.exec(part)?.[1]?.replaceAll('""', '"');
  return snowflake ? (quoted ?? part.toUpperCase()) : (quoted ?? part).toLowerCase();
}

/** Use the actual tables bound to the cubes, not dbt's optional column type hints. */
async function typesOf(context: Context, table: string): Promise<Map<string, string>> {
  const snowflake = context.cube.warehouse === "snowflake";
  const parts = table.split(".").map((part) => tablePart(part, snowflake));
  const name = parts.at(-1) ?? "";
  const database = snowflake && parts.length === 3 ? parts[0] : undefined;
  const found = await readTablesNamed(context, name, database);
  const [matched, ...others] = found.filter(({ catalog, schema, name: candidate }) =>
    [catalog, schema, candidate]
      .slice(-parts.length)
      .every((part, index) => (snowflake ? part : part.toLowerCase()) === parts[index]),
  );
  if (matched === undefined || others.length > 0) {
    throw new CommandError("conflict", `Cube could not identify the warehouse table ${table}.`);
  }
  return new Map(
    Object.entries(matched.columns).map(([column, type]) => [
      snowflake ? column : column.toLowerCase(),
      type,
    ]),
  );
}

/** Mixed types can make distinct target keys equal after the warehouse coerces them. */
export async function checkJoinTypes(
  context: Context,
  { from, to, pairs }: JoinTypes,
): Promise<void> {
  const sources = await typesOf(context, from);
  const targets = from === to ? sources : await typesOf(context, to);
  const snowflake = context.cube.warehouse === "snowflake";
  for (const { column, toColumn } of pairs) {
    const source = sources.get(tablePart(column, snowflake)) ?? "";
    const target = targets.get(tablePart(toColumn, snowflake)) ?? "";
    if (source === "" || source !== target) {
      throw new CommandError(
        "conflict",
        `Composite join columns must have the same warehouse type. ${from}.${column} is ${source === "" ? "unknown" : source}; ${to}.${toColumn} is ${target === "" ? "unknown" : target}. Make the types match in dbt before joining.`,
      );
    }
  }
}
