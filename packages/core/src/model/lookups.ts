// A cube's lookups (docs/cube-conventions.md#lookups-added-from-dipper): other dbt marts a cube
// reads beside its own, each LEFT JOINed many-to-one on column pairs, with chosen columns. Dipper
// writes such a cube with SQL of its own, and the cube's meta says what the SQL reads, so Dipper
// reads it back without parsing SQL. No Node modules, so the browser can read the schemas too.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { MODEL_NAME } from "./names.ts";

/** A column's name as SQL takes it with no quotes. */
const COLUMN = "^[A-Za-z_][A-Za-z0-9_]*$";
/** A table's name with what comes before it, such as lake.marts.dim_products. */
const TABLE = "^[A-Za-z_][A-Za-z0-9_]*([.][A-Za-z_][A-Za-z0-9_]*)*$";

/** What the base mart's rows are joined to the lookup's by, as a column pair. */
const Pair = Type.Object(
  {
    column: Type.String({
      pattern: COLUMN,
      description: "The column of the cube's own mart, or of the lookup from names.",
    }),
    from: Type.Optional(
      Type.String({
        pattern: MODEL_NAME,
        description:
          "For a lookup chained off another, such as a product's brand through the product: the earlier lookup column belongs to, by its alias. Left out, column is the cube's own mart's.",
      }),
    ),
    to_column: Type.String({
      pattern: COLUMN,
      description: "The lookup mart's column that holds the same value.",
    }),
  },
  { additionalProperties: false },
);

/** A column the cube takes from the lookup, under the name the cube reads it by. */
const Picked = Type.Object(
  {
    column: Type.String({ pattern: COLUMN, description: "The lookup mart's column." }),
    as: Type.Optional(
      Type.String({
        pattern: COLUMN,
        maxLength: 60,
        description:
          "The name the cube reads it by, such as product_category. Left out, it is the column's own name. Needed where the cube's mart or another lookup has a column by that name.",
      }),
    ),
  },
  { additionalProperties: false },
);

const Lookup = Type.Object(
  {
    mart: Type.String({
      pattern: MODEL_NAME,
      description:
        "The dbt mart to look up, as mart.list names it, such as dim_products. Each of the cube's rows matches at most one of its rows.",
    }),
    alias: Type.Optional(
      Type.String({
        pattern: MODEL_NAME,
        maxLength: 60,
        description:
          "The name the cube's SQL joins this lookup as. Left out, it is the mart's name. Needed to look up one mart twice, such as dim_addresses as billing_address and as shipping_address, or the cube's own mart, such as a manager's row for each employee: give each column an as then, so the names don't clash.",
      }),
    ),
    on: Type.Array(Pair, {
      minItems: 1,
      maxItems: 6,
      description:
        "The column pairs a row of the cube's mart matches a row of the lookup on, such as [{column: sku, to_column: sku}]. Together they must tell the lookup's rows apart.",
    }),
    columns: Type.Optional(
      Type.Array(Picked, {
        minItems: 1,
        maxItems: 60,
        description:
          "The lookup's columns the cube reads. Left out, every column dbt's YAML describes but the ones in on.",
      }),
    ),
    table: Type.Optional(
      Type.String({
        pattern: TABLE,
        maxLength: 200,
        description:
          "The lookup mart's table as Cube reads it. Leave it out: Dipper names it the way the model's other cubes name theirs.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type LookupAsk = Static<typeof Lookup>;

/** The lookups a cube.draft or cube.change takes, with what the command adds of them. */
export const lookupsInput = (more = ""): ReturnType<typeof Type.Array<typeof Lookup>> =>
  Type.Array(Lookup, {
    maxItems: 6,
    description: `Other dbt marts the cube reads beside its own, such as dim_products for order lines, so their columns are the cube's too. Each is a LEFT JOIN many-to-one: every row of the cube's mart stays, and a row with no match has those columns empty. Dimensions, metrics, and segments then name a lookup column by its name in the cube.${more}`,
  });

/** A lookup as the cube's meta holds it: its table, its pairs, and every column it reads. */
const Stored = Type.Object({
  mart: Type.String(),
  alias: Type.Optional(Type.String()),
  table: Type.String(),
  on: Type.Array(
    Type.Object({
      column: Type.String(),
      to_column: Type.String(),
      from: Type.Optional(Type.String()),
    }),
  ),
  columns: Type.Array(Type.Object({ column: Type.String(), as: Type.Optional(Type.String()) })),
});
export type StoredLookup = Static<typeof Stored>;

/** A cube's lookups as Dipper wrote them. */
export const StoredLookups = Type.Array(Stored, {
  description:
    "The other dbt marts the cube reads, each with its column pairs and the columns it takes.",
});

/** What the meta of a cube with lookups says: its own mart and table, and each lookup. */
const Reads = Type.Object({
  mart: Type.String(),
  table: Type.String(),
  lookups: Type.Array(Stored, { minItems: 1 }),
});
export type LookupReads = Static<typeof Reads>;

/** What a cube with SQL of its own reads, by its meta. Undefined for any other cube. */
export function lookupsIn(cube: {
  readonly sql?: string | undefined;
  readonly meta?: unknown;
}): LookupReads | undefined {
  if (cube.sql === undefined || !Value.Check(Reads, cube.meta)) {
    return undefined;
  }
  const { mart, table, lookups } = cube.meta;
  return { mart, table, lookups };
}

const Declared = Type.Object({ mart: Type.String({ pattern: MODEL_NAME }) });

/**
 * The dbt mart whose columns a cube's SQL written by hand returns, by its meta.mart. Undefined for a
 * cube on a table, one Dipper wrote with lookups, or one whose meta names no mart.
 */
export function declaredMartOf(cube: {
  readonly sql?: string | undefined;
  readonly meta?: unknown;
}): string | undefined {
  if (cube.sql === undefined || lookupsIn(cube) !== undefined) {
    return undefined;
  }
  return Value.Check(Declared, cube.meta) ? cube.meta.mart : undefined;
}

/** The name the cube reads a lookup column by. */
export const nameOfPicked = (picked: StoredLookup["columns"][number]): string =>
  picked.as ?? picked.column;

/** The name the cube's SQL joins a lookup as: its alias, or else its mart's name. */
export const aliasOf = (lookup: Pick<StoredLookup, "mart" | "alias">): string =>
  lookup.alias ?? lookup.mart;

/** The SQL that reads the base mart with its lookups joined. */
function lookupSql({ table, lookups }: Omit<Reading, "mart">): string {
  const picked = lookups.flatMap((lookup) =>
    lookup.columns.map((each) => `${aliasOf(lookup)}.${each.column} AS ${nameOfPicked(each)}`),
  );
  const joins = lookups.map((lookup) => {
    const as = aliasOf(lookup);
    const pairs = lookup.on.map(
      ({ column, to_column, from }) => `${from ?? "base"}.${column} = ${as}.${to_column}`,
    );
    return `LEFT JOIN ${lookup.table} AS ${as}\n  ON ${pairs.join("\n  AND ")}`;
  });
  return [`SELECT base.*, ${picked.join(", ")}`, `FROM ${table} AS base`, ...joins].join("\n");
}

/** What a cube reads: its mart, the mart's table, and its lookups, which may be none. */
interface Reading {
  readonly mart: string;
  readonly table: string;
  readonly source?: string | undefined;
  readonly lookups: readonly StoredLookup[];
}

/**
 * The cube's own keys and the meta keys that say what it reads: the mart's table alone, or SQL that
 * joins its lookups, with the meta that names them. Undefined takes a key out.
 */
export function readsFor({ mart, table, lookups, source }: Reading): {
  own: { sql_table: string | undefined; sql: string | undefined };
  meta: {
    mart: string | undefined;
    table: string | undefined;
    lookups: StoredLookup[] | undefined;
  };
} {
  const any = lookups.length > 0;
  return {
    own: {
      sql_table: any || source !== undefined ? undefined : table,
      sql: any
        ? lookupSql({ table: source === undefined ? table : `(${source})`, lookups })
        : source,
    },
    meta: {
      mart: any || source !== undefined ? mart : undefined,
      table: any && table !== "" ? table : undefined,
      lookups: any ? [...lookups] : undefined,
    },
  };
}
