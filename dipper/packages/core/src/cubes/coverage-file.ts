// The coverage cube Dipper adds for a client whose loads run in Dipper Connectors
// (concept/data-stack.md#freshness, docs/cube-conventions.md#coverage). Dipper Connectors publishes
// pipelines.coverage beside the raw data, and freshness needs a cube on it. So the first time a
// cube that names its sources is written, the coverage cube goes into the same commit, and nobody
// writes it by hand. `pnpm client:new` writes the same file into a new client's repo.
import type { Context } from "../command.ts";
import type { Warehouse } from "../warehouse-settings.ts";
import { repoText, type RepoFile } from "../repo/files.ts";
import { readModel } from "../model/model.ts";

/** Where the coverage cube goes. */
const COVERAGE_FILE = "model/cubes/coverage.yml";

/** The cube's name, which a cube's sources are looked up in unless it names another. */
const COVERAGE = "coverage";

/** What a commit's message says after its own change when the coverage cube went in with it. */
export const ADDED_COVERAGE = ", with the coverage cube";

/** The schema and relation Dipper Connectors publishes coverage as. */
export const COVERAGE_RELATION = "pipelines.coverage";

/** The columns of it that the cube reads. */
export const COVERAGE_COLUMNS = { source: "source", until: "complete_until" } as const;

/** A table's name in up to three parts, such as lake.marts.fct_orders, each a plain name. */
const TABLE = /^[A-Za-z_][A-Za-z0-9_$]*(?:[.][A-Za-z_][A-Za-z0-9_$]*){0,2}$/u;

/** `complete_until` as an ISO instant in UTC, in the warehouse's SQL. */
const UNTIL: Readonly<Record<Warehouse, string>> = {
  duckdb: `strftime(timezone('UTC', ${COVERAGE_COLUMNS.until}), '%Y-%m-%dT%H:%M:%SZ')`,
  snowflake: `to_char(convert_timezone('UTC', ${COVERAGE_COLUMNS.until}), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
};

/** What the coverage cube is written for. */
export interface CoverageFor {
  /** The warehouse Cube reads. Unset, DuckDB. */
  readonly warehouse?: Warehouse | undefined;
  /**
   * A cube's table as the model names it, such as DIPPER_SAMPLE_SHOP.DEVELOPMENT_MARTS.fct_orders. Where
   * it names its database or catalog, coverage is read from the same one.
   */
  readonly table?: string | undefined;
}

/** Dipper Connectors' coverage relation, in the database or catalog the cube's table names, if it names one. */
function relationFor(table: string | undefined): string {
  const parts = table !== undefined && TABLE.test(table) ? table.split(".") : [];
  const [database] = parts;
  return parts.length === 3 && database !== undefined
    ? `${database}.${COVERAGE_RELATION}`
    : COVERAGE_RELATION;
}

/** The coverage cube's file. */
export function coverageCubeText({ warehouse = "duckdb", table }: CoverageFor = {}): string {
  return `# How far each source's data is known to be complete, which Dipper Connectors publishes. Dipper reads it
# for source freshness only. Reports need evidence from their own successful build.
# Only Dipper's own group sees this cube. Added by Dipper.
cubes:
  - name: ${COVERAGE}
    sql_table: ${relationFor(table)}
    dimensions:
      - name: source
        sql: ${COVERAGE_COLUMNS.source}
        type: string
        primary_key: true
        public: true
      - name: complete_until
        description: Every change before this time is loaded, as an ISO instant in UTC.
        sql: >-
          ${UNTIL[warehouse]}
        type: string
    access_policy:
      - group: dipper
        member_level: { includes: "*" }
`;
}

/** A cube that is about to be written, as far as freshness goes. */
export interface Written {
  /** The sources the cube names once written. */
  readonly sources?: readonly string[] | undefined;
  /** The cube's table, as the model names it. */
  readonly table?: string | undefined;
}

/**
 * The coverage cube's file, to write in the same commit as a cube that names its sources, or
 * nothing. Nothing when the cube names no sources, when the model has a coverage cube or a file
 * where it would go, and when the client has no client.yaml: its loads then don't run in
 * Dipper Connectors, so nothing publishes the relation the cube would read.
 */
export async function withCoverageCube(
  context: Pick<Context, "repoDir" | "cube">,
  { sources = [], table }: Written,
): Promise<RepoFile[]> {
  const { repoDir } = context;
  if (sources.length === 0 || (await repoText(repoDir, "client.yaml")) === undefined) {
    return [];
  }
  const [model, there] = await Promise.all([readModel(repoDir), repoText(repoDir, COVERAGE_FILE)]);
  if (there !== undefined || model.some(({ cube }) => cube.name === COVERAGE)) {
    return [];
  }
  return [
    { file: COVERAGE_FILE, text: coverageCubeText({ warehouse: context.cube.warehouse, table }) },
  ];
}
