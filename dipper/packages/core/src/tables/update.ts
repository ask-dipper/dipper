// Brings the stack's Postgres up to the newest numbered change (changes.ts). The web server does
// as it starts, and stack.migrate does when asked; any other command only checks that the database
// isn't behind the code.
import Type, { type Static } from "typebox";
import { CHANGES, type Moved } from "./changes.ts";
import { ContextCheck } from "./check-context.ts";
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
  context: Type.Optional(ContextCheck),
});
export type SchemaUpdate = Static<typeof SchemaUpdate>;

function missingDefaults(): never {
  throw new Error(
    "Home needs the workspace to read its starting metrics. Run stack.migrate there.",
  );
}

const NOTHING: Moved = {
  homeMetrics: missingDefaults,
  aiKeys: async () => Promise.resolve([]),
  brandContext: async () => Promise.resolve(undefined),
  noteHome: async () => Promise.resolve({ workspace: undefined, personOf: () => undefined }),
  events: async () => Promise.resolve(undefined),
  terms: async () => Promise.resolve([]),
};

/** The same transaction covers both data transfers and the surrounding schema changes. */
export async function applyChanges(
  tx: Queries,
  changes: typeof CHANGES,
  moved: Partial<Moved> = {},
): Promise<void> {
  for (const step of changes.flat()) {
    if (typeof step === "string") {
      await tx.query(step);
    } else {
      await step(tx, { ...NOTHING, ...moved });
    }
  }
}

/** Applies the changes the database lacks, in one transaction, and records the last one. */
export async function updateSchema(
  sql: Sql,
  changes: typeof CHANGES = CHANGES,
  moved: Partial<Moved> = {},
): Promise<SchemaUpdate> {
  return sql.transaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(${String(LOCK)})`);
    await tx.query(VERSION_TABLE);
    const version = await versionOf(tx);
    if (version >= changes.length) {
      return { from: version, to: version };
    }
    await applyChanges(tx, changes.slice(version), moved);
    await tx.query(SAVE, [changes.length]);
    return { from: version, to: changes.length };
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
  if (version < CHANGES.length) {
    throw new Error(
      `The database is at version ${String(version)} and this code needs version ${String(CHANGES.length)}. ${UPDATE}`,
    );
  }
}
