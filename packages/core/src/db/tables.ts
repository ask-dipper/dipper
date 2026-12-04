// Brings the stack's Postgres up to the newest numbered change (changes.ts). The web server does
// as it starts; a command only checks that the database isn't behind the code.
import Type from "typebox";
import { CHANGES } from "./changes.ts";
import { rowsOf, type Queries, type Sql } from "./sql.ts";

/** Any fixed number: it names the lock that has two web servers starting at once take turns. */
const LOCK = 681;

/** One row: the last change applied. */
const VERSION_TABLE = `CREATE TABLE IF NOT EXISTS schema_version (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  version integer NOT NULL
)`;
const READ = "SELECT version FROM schema_version";
const SAVE = `INSERT INTO schema_version (version) VALUES ($1)
  ON CONFLICT (one) DO UPDATE SET version = EXCLUDED.version`;

const Version = Type.Object({ version: Type.Integer() });

/** The last change the database has, or 0 for one made before changes were numbered. */
async function versionOf(sql: Queries): Promise<number> {
  return rowsOf(Version, (await sql.query(READ)).rows)[0]?.version ?? 0;
}

/** Applies the changes the database lacks, in one transaction, and records the last one. */
export async function updateSchema(
  sql: Sql,
  changes: readonly (readonly string[])[] = CHANGES,
): Promise<void> {
  await sql.transaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(${String(LOCK)})`);
    await tx.query(VERSION_TABLE);
    const version = await versionOf(tx);
    if (version >= changes.length) {
      return;
    }
    for (const statement of changes.slice(version).flat()) {
      await tx.query(statement);
    }
    await tx.query(SAVE, [changes.length]);
  });
}

/**
 * Rejects if the database can't be reached, no web server has updated it, or it is behind the
 * code. A newer database is fine, so an older command still runs after a server updates it.
 */
export async function checkSchema(
  sql: Queries,
  changes: readonly (readonly string[])[] = CHANGES,
): Promise<void> {
  const version = await versionOf(sql);
  if (version < changes.length) {
    throw new Error(
      `The database is at version ${String(version)} and this code needs version ${String(changes.length)}. Start the web server to update it.`,
    );
  }
}
