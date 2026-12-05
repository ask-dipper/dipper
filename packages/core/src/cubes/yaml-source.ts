// Source validation for Cube YAML authoring: enforces dbt marts (sql_table) and validated Dipper
// lookups for new or changed sources while preserving unchanged hand-written sql on existing cubes.
import type { Context } from "../command.ts";
import { CommandError, invalidInput } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import type { Located, ModelCube } from "../model/model.ts";
import { planLookups, type LookupCount } from "./lookup-plan.ts";
import { declaredMartOf, lookupsIn, readsFor, type LookupAsk } from "./lookups.ts";
import { findMart } from "./members.ts";
import { tablesOf, withLookups, type CubeMart, type Reading } from "./reads.ts";
import { tableOf } from "./table.ts";
import { normalizeNewlines } from "./yaml-draft.ts";

const SAFE_TABLE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*){0,2}$/;

export interface ValidatedSource {
  readonly mart: CubeMart | undefined;
  readonly table: string | undefined;
  readonly reading: Reading | undefined;
  readonly lookupCounts: readonly LookupCount[];
  readonly warnings: readonly string[];
  readonly sourceChanged: boolean;
}

function asLookupAsks(reads: NonNullable<ReturnType<typeof lookupsIn>>): LookupAsk[] {
  return reads.lookups.map(({ mart, alias, table, on, columns }) => ({
    mart,
    ...(alias === undefined ? {} : { alias }),
    table,
    on: on.map(({ column, to_column, from }) => ({
      column,
      to_column,
      ...(from === undefined ? {} : { from }),
    })),
    columns: columns.map(({ column, as }) => ({
      column,
      ...(as === undefined ? {} : { as }),
    })),
  }));
}

function hasMetaField(meta: unknown, keys: readonly string[]): boolean {
  return typeof meta === "object" && meta !== null && keys.some((key) => key in meta);
}

function checkExpectedLookupSql(actualSql: string, expectedSql: string | undefined): void {
  if (normalizeNewlines(actualSql).trim() !== normalizeNewlines(expectedSql ?? "").trim()) {
    throw invalidInput(
      "A cube with meta.lookups must use Dipper's SELECT ... FROM ... LEFT JOIN ... SQL.",
    );
  }
}

function validateLookupsSource(
  context: Context,
  known: {
    readonly otherModel: readonly Located[];
    readonly marts: readonly Mart[];
    readonly schemas: ReadonlyMap<string, string>;
  },
  before: ModelCube | undefined,
  after: ModelCube,
): ValidatedSource {
  const reads = lookupsIn(after);
  if (reads === undefined || after.sql === undefined) {
    throw invalidInput(
      "A cube using meta.lookups must include meta.mart, meta.table, at least one lookup, and Dipper's lookup sql.",
    );
  }
  const baseMart = findMart(known.marts, reads.mart);
  const tables = known.otherModel.flatMap(({ cube }) => tablesOf(cube));
  tableOf(
    { tables, marts: known.marts, schemas: known.schemas },
    { mart: reads.mart, table: reads.table },
  );
  const planned = planLookups(asLookupAsks(reads), {
    mart: baseMart,
    marts: known.marts,
    known: { tables, marts: known.marts, schemas: known.schemas },
    was: lookupsIn(before ?? {})?.lookups ?? [],
    warehouse: context.cube.warehouse,
  });
  checkExpectedLookupSql(
    after.sql,
    readsFor({ mart: reads.mart, table: reads.table, lookups: planned.lookups }).own.sql,
  );
  const samePreviousSql =
    before !== undefined &&
    before.sql_table === undefined &&
    normalizeNewlines(after.sql).trim() === normalizeNewlines(before.sql ?? "").trim();
  return {
    mart: withLookups(baseMart, planned.lookups, known.marts),
    table: reads.table,
    reading: { name: after.name, mart: reads.mart, lookups: planned.lookups },
    lookupCounts: planned.counts,
    warnings: planned.warnings,
    sourceChanged: !samePreviousSql,
  };
}

function validateTableSource(
  marts: readonly Mart[],
  before: ModelCube | undefined,
  after: ModelCube,
): ValidatedSource {
  const table = after.sql_table ?? "";
  if (!SAFE_TABLE.test(table)) {
    throw invalidInput(`sql_table "${table}" is not a valid table identifier.`);
  }
  if (hasMetaField(after.meta, ["lookups", "table"])) {
    throw invalidInput("Remove meta.lookups and meta.table when switching back to sql_table.");
  }
  const sourceChanged = before === undefined || before.sql_table !== table;
  const martName = table.split(".").at(-1) ?? "";
  const base = sourceChanged
    ? findMart(marts, martName)
    : marts.find((each) => each.name === martName);
  const resolved =
    base === undefined
      ? { mart: undefined, reading: undefined }
      : {
          mart: withLookups(base, [], marts),
          reading: { name: after.name, mart: base.name, lookups: [] },
        };
  return {
    ...resolved,
    table,
    lookupCounts: [],
    warnings: [],
    sourceChanged,
  };
}

function validateHandSqlSource(
  marts: readonly Mart[],
  before: ModelCube | undefined,
  after: ModelCube,
): ValidatedSource {
  if (before === undefined) {
    throw invalidInput(
      "New cubes must read a dbt mart via sql_table (or Dipper lookups), not hand-written sql.",
    );
  }
  if (lookupsIn(before) !== undefined) {
    throw invalidInput(
      "Remove lookups by switching to sql_table, or keep meta.mart, meta.table, and meta.lookups.",
    );
  }
  if (normalizeNewlines(after.sql ?? "") !== normalizeNewlines(before.sql ?? "")) {
    throw new CommandError(
      "invalid_input",
      "Hand-written sql on an existing cube cannot be edited through cube.yaml.draft; keep sql unchanged.",
    );
  }
  const declared = declaredMartOf(after);
  const base = declared === undefined ? undefined : findMart(marts, declared);
  return {
    mart: base === undefined ? undefined : withLookups(base, [], marts),
    table: undefined,
    reading: base === undefined ? undefined : { name: after.name, mart: base.name, lookups: [] },
    lookupCounts: [],
    warnings: [],
    sourceChanged: declared !== declaredMartOf(before),
  };
}

/** Validates the cube's data source (`sql_table`, Dipper lookups, or preserved hand-written `sql`). */
export function validateCubeYamlSource(
  context: Context,
  known: {
    readonly otherModel: readonly Located[];
    readonly marts: readonly Mart[];
    readonly schemas: ReadonlyMap<string, string>;
  },
  { before, after }: { readonly before: ModelCube | undefined; readonly after: ModelCube },
): ValidatedSource {
  const hasTable = after.sql_table !== undefined;
  const hasSql = after.sql !== undefined;
  if (hasTable === hasSql) {
    throw invalidInput(`Cube ${after.name} must set either sql_table or sql, not both or neither.`);
  }
  if (hasTable) {
    return validateTableSource(known.marts, before, after);
  }
  const hasLookupsKey =
    typeof after.meta === "object" && after.meta !== null && "lookups" in after.meta;
  if (lookupsIn(after) !== undefined || hasLookupsKey) {
    return validateLookupsSource(context, known, before, after);
  }
  return validateHandSqlSource(known.marts, before, after);
}
