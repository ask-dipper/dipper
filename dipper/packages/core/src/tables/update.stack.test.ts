// The schema on this run's Postgres: a new database and one from Dipper 0.18.0 end with the same
// tables, columns and indexes, and an older one is refused.
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { testDatabases } from "../test/databases.ts";
import { releaseTables } from "../test/release-database.ts";
import { NEWEST_VERSION, OLDEST_VERSION } from "./changes.ts";
import { checkSchema, updateSchema } from "./update.ts";

const STARTS = ["schema_empty", "schema_release"] as const;
const TWO_SERVERS = "schema_two_servers";
const OLD = "schema_too_old";
const UNNUMBERED = "schema_unnumbered";
const { connect } = testDatabases(...STARTS, TWO_SERVERS, OLD, UNNUMBERED);

/**
 * The database's shape: each column with its type, nullability, and default, and each index and
 * constraint. Columns go by name, since a column a change added comes last in its table.
 */
async function shapeOf(database: string) {
  const sql = connect(database);
  const columns = await sql.query(
    `SELECT table_name, column_name, data_type, is_nullable, column_default, is_identity
     FROM information_schema.columns WHERE table_schema = 'public'
     ORDER BY table_name, column_name`,
  );
  const indexes = await sql.query(
    `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
     ORDER BY tablename, indexname`,
  );
  const constraints = await sql.query(
    `SELECT conrelid::regclass::text AS on_table, conname, pg_get_constraintdef(oid) AS definition
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace
     ORDER BY on_table, conname`,
  );
  const { rows: version } = await sql.query("SELECT version FROM schema_version");
  return { columns: columns.rows, indexes: indexes.rows, constraints: constraints.rows, version };
}

it("brings a new database and one from 0.18.0 to the same shape", async () => {
  const [empty, release] = STARTS;
  expect(await updateSchema(connect(empty))).toEqual({ from: 0, to: NEWEST_VERSION });
  await releaseTables(connect(release));
  expect((await rejectionOf(checkSchema(connect(release)))).message).toMatch(
    new RegExp(`version ${String(OLDEST_VERSION)} .* needs version ${String(NEWEST_VERSION)}`),
  );
  expect(await updateSchema(connect(release))).toEqual({
    from: OLDEST_VERSION,
    to: NEWEST_VERSION,
  });
  const shape = await shapeOf(empty);
  expect(shape.version).toEqual([{ version: NEWEST_VERSION }]);
  expect(shape.columns.length).toBeGreaterThan(0);
  expect(await shapeOf(release)).toEqual(shape);
  await checkSchema(connect(release));
});

it("lets two servers that start at once take turns", async () => {
  const [one, two] = [connect(TWO_SERVERS), connect(TWO_SERVERS)];
  const updates = await Promise.all([updateSchema(one), updateSchema(two)]);
  expect(updates.map(({ from }) => from).toSorted((a, b) => a - b)).toEqual([0, NEWEST_VERSION]);
});

it("refuses a database from before 0.18.0, and changes nothing in it", async () => {
  const sql = connect(OLD);
  await releaseTables(sql);
  await sql.query("UPDATE schema_version SET version = $1", [OLDEST_VERSION - 1]);
  const before = await shapeOf(OLD);
  expect((await rejectionOf(updateSchema(sql))).message).toContain("with Dipper 0.18.0 first");
  expect(await shapeOf(OLD)).toEqual(before);
  // One made before changes were numbered has tables and no version.
  const unnumbered = connect(UNNUMBERED);
  await unnumbered.query("CREATE TABLE usage_event (id bigint)");
  expect((await rejectionOf(updateSchema(unnumbered))).message).toContain("version 0");
  const { rows } = await unnumbered.query("SELECT to_regclass('schema_version') AS made");
  expect(rows).toEqual([{ made: null }]);
});
