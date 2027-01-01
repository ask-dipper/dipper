// Brings the stack's Postgres up to the newest numbered change (changes.ts), starting a new database
// from the tables in baseline.ts. The web server does as it starts, and stack.migrate does when
// asked; any other command only checks that the database isn't behind the code.
import Type, { type Static } from "typebox";
import { BASELINE, BASELINE_VERSION } from "./baseline.ts";
import { CHANGES, NEWEST_VERSION, OLDEST_VERSION } from "./changes.ts";
import { rowsOf, type Queries, type Sql } from "../db/sql.ts";

/** Any fixed number: it names the lock that has two processes updating at once take turns. */
const LOCK = 681;

/** One row: the last change applied. */
const VERSION_TABLE = `CREATE TABLE IF NOT EXISTS schema_version (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  version integer NOT NULL
)`;
const READ = "SELECT version FROM schema_version";
const SAVE = `INSERT INTO schema_version (version) VALUES ($1)
  ON CONFLICT (one) DO UPDATE SET version = EXCLUDED.version`;

/** Whether any process has made the tables. */
const MADE = "SELECT to_regclass('schema_version') IS NOT NULL AS made";
const Made = Type.Object({ made: Type.Boolean() });

const UPDATE = "Run stack.migrate, or start the web server, to update it.";

const Version = Type.Object({ version: Type.Integer() });

/** The last change the database has, or 0 for one made before changes were numbered. */
async function versionOf(sql: Queries): Promise<number> {
  return rowsOf(Version, (await sql.query(READ)).rows)[0]?.version ?? 0;
}

/** The change a database was at, and the one it is at now. The same when it lacked none. */
export const SchemaUpdate = Type.Object({
  from: Type.Integer({
    description: "The change the database was at. 0 for one with no tables.",
  }),
  to: Type.Integer({ description: "The change it is at now." }),
});
export type SchemaUpdate = Static<typeof SchemaUpdate>;

/** A table every Dipper has had, so a database with it and no version predates the numbers. */
const USED = "SELECT to_regclass('usage_event') IS NOT NULL AS made";

async function isNew(sql: Queries): Promise<boolean> {
  return rowsOf(Made, (await sql.query(USED)).rows)[0]?.made !== true;
}

/** What a database at this version lacks. */
function missing(version: number): readonly string[] {
  return CHANGES.slice(version - OLDEST_VERSION).flat();
}

/**
 * Makes the tables of a new database, or applies the changes an older one lacks, in one transaction,
 * and records the last change. Rejects for a database from before Dipper 0.18.0, changing nothing.
 */
export async function updateSchema(sql: Sql): Promise<SchemaUpdate> {
  return sql.transaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(${String(LOCK)})`);
    await tx.query(VERSION_TABLE);
    const version = await versionOf(tx);
    if (version >= NEWEST_VERSION) {
      return { from: version, to: version };
    }
    const fresh = version === 0 && (await isNew(tx));
    if (!fresh && version < OLDEST_VERSION) {
      throw new Error(
        `It is at version ${String(version)}, from before Dipper 0.18.0. Run stack.migrate with Dipper 0.18.0 first, then update it again here. Nothing was changed.`,
      );
    }
    const steps = fresh ? [...BASELINE, ...missing(BASELINE_VERSION)] : missing(version);
    for (const step of steps) {
      await tx.query(step);
    }
    await tx.query(SAVE, [NEWEST_VERSION]);
    return { from: version, to: NEWEST_VERSION };
  });
}

/**
 * Rejects if the database can't be reached, has no tables yet, or is behind the code. A newer database is fine, so an older command still runs after a server updates it.
 */
export async function checkSchema(sql: Queries): Promise<void> {
  const [found] = rowsOf(Made, (await sql.query(MADE)).rows);
  if (found?.made !== true) {
    throw new Error(`The database has no tables yet. ${UPDATE}`);
  }
  const version = await versionOf(sql);
  if (version < NEWEST_VERSION) {
    throw new Error(
      `The database is at version ${String(version)} and this code needs version ${String(NEWEST_VERSION)}. ${UPDATE}`,
    );
  }
}
