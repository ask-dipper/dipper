// A dbt relation as Cube reads it. Published cubes show which database and schema qualify the
// table name. Cube drafts and snapshot history reads use the same inference.
import { invalidInput } from "../errors.ts";

/** What a cube's table is named from. */
export interface KnownTables {
  /** The model's cubes' tables, such as lake.marts.fct_orders, where they name one. */
  readonly tables: readonly (string | undefined)[];
  /** The dbt project's marts. */
  readonly marts: readonly { readonly name: string }[];
  /** The schema dbt builds a mart in, where the project's files name one. */
  readonly schemas: ReadonlyMap<string, string>;
}

/** What a cube on `mart` would put before the mart's name, read from another cube's table. */
function prefixFrom(known: KnownTables, table: string, mart: string): string | undefined {
  const dot = table.lastIndexOf(".");
  const other = table.slice(dot + 1);
  if (dot <= 0 || !known.marts.some(({ name }) => name === other)) {
    return undefined;
  }
  const prefix = table.slice(0, dot);
  const [from, to] = [known.schemas.get(other), known.schemas.get(mart)];
  if (from === undefined || to === undefined) {
    return from === to ? prefix : undefined;
  }
  const at = prefix.toLowerCase().lastIndexOf(from.toLowerCase());
  // The catalog can contain the same word. Only its following schema is a candidate.
  if (at <= prefix.lastIndexOf(".")) {
    return undefined;
  }
  // The other cube spells the schema as the warehouse does, in capitals on Snowflake, where the
  // project's files spell it small. The new mart's schema is spelled as the other cube's is.
  const was = prefix.slice(at, at + from.length);
  const spelled = was === was.toUpperCase() && was !== was.toLowerCase() ? to.toUpperCase() : to;
  return `${prefix.slice(0, at)}${spelled}${prefix.slice(at + from.length)}`;
}

/** The table a draft must name, since the other cubes don't settle it. */
function mustName(prefixes: readonly string[], mart: string, schema: string | undefined): never {
  throw invalidInput(
    prefixes.length === 0
      ? `No cube reads a mart Dipper can name this one's table from. Name it with table, such as lake.${schema ?? "marts"}.${mart}.`
      : `By the model's other cubes, the mart's table could start with ${prefixes.join(" or ")}. Name the table with table.`,
  );
}

/**
 * The mart's table: the one the draft names, or else the one the other cubes settle. It is
 * always the mart's own.
 */
export function tableOf(known: KnownTables, draft: { mart: string; table?: string }): string {
  const { mart, table } = draft;
  const found = known.tables.map((each) => prefixFrom(known, each ?? "", mart));
  const prefixes = [...new Set(found.filter((prefix) => prefix !== undefined))];
  const [only, ...more] = prefixes;
  if (table === undefined) {
    return only !== undefined && more.length === 0
      ? `${only}.${mart}`
      : mustName(prefixes, mart, known.schemas.get(mart));
  }
  const dot = table.lastIndexOf(".");
  if (table.slice(dot + 1) !== mart) {
    throw invalidInput(`The table must be the mart's own, ending in ${mart}.`);
  }
  // A table the draft names wins over the other cubes', since dbt may build the mart in a schema
  // the project's files don't show. Cube runs it before the cube is published.
  return table;
}
