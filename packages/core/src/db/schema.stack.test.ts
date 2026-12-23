// The numbered schema changes on this run's Postgres: a new database, one at an older version, and
// one made before the changes were numbered all end with the same tables, columns, and indexes.
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readTestStack } from "../config.ts";
import { CHANGES } from "./changes.ts";
import { postgres } from "./postgres.ts";
import { checkSchema, updateSchema } from "./tables.ts";

const ADMIN_URL = readTestStack().databaseUrl;
const STARTS = ["schema_empty", "schema_older", "schema_unnumbered"] as const;
const urlOf = (database: string): string => ADMIN_URL.replace(/\/dipper$/, `/${database}`);

const admin = new Pool({ connectionString: ADMIN_URL });
const closing: (() => Promise<void>)[] = [];

const fail = (error: unknown): void => {
  throw error;
};

beforeAll(async () => {
  for (const database of STARTS) {
    await admin.query(`CREATE DATABASE ${database}`);
  }
});

afterAll(async () => {
  await Promise.all(closing.map(async (close) => close()));
  await admin.end();
});

/** A connection to one of the test's databases, closed when the tests end. */
function connect(database: string) {
  const sql = postgres(urlOf(database), fail);
  closing.push(sql.close);
  return sql;
}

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

it("brings a new, an older, and an unnumbered database to the same shape", async () => {
  const [empty, older, unnumbered] = STARTS;
  expect(await updateSchema(connect(empty))).toEqual({ from: 0, to: CHANGES.length });
  // An older database: one a server updated when change 1 was the last.
  await updateSchema(connect(older), CHANGES.slice(0, 1));
  expect((await rejectionOf(checkSchema(connect(older)))).message).toMatch(
    new RegExp(`version 1 .* needs version ${String(CHANGES.length)}`),
  );
  expect(await updateSchema(connect(older))).toEqual({ from: 1, to: CHANGES.length });
  // A database made before changes were numbered: every table as it was, with no version.
  const before = connect(unnumbered);
  for (const statement of CHANGES.flat()) {
    await before.query(statement);
  }
  await updateSchema(before);

  const shape = await shapeOf(empty);
  expect(shape.version).toEqual([{ version: CHANGES.length }]);
  expect(shape.columns).toContainEqual(
    expect.objectContaining({ table_name: "alert_run", column_name: "as_of" }),
  );
  expect(shape.columns).toContainEqual(
    expect.objectContaining({ table_name: "routine", column_name: "skill_inputs" }),
  );
  expect(shape.columns).toContainEqual(
    expect.objectContaining({ table_name: "routine_run", column_name: "cost_usd" }),
  );
  expect(await shapeOf(older)).toEqual(shape);
  expect(await shapeOf(unnumbered)).toEqual(shape);
  const completion: Promise<unknown> = checkSchema(connect(empty));
  expect(await completion).toBeUndefined();
});

it("lets two servers start at once, one after the other", async () => {
  const [empty] = STARTS;
  await connect(empty).query("DROP TABLE schema_version");
  await Promise.all([updateSchema(connect(empty)), updateSchema(connect(empty))]);
  const { rows } = await connect(empty).query("SELECT version FROM schema_version");
  expect(rows).toEqual([{ version: CHANGES.length }]);
});
