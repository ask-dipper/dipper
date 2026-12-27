// Only for a standalone workspace with no configured Postgres. Never switch stores on an
// outage: that would give a retry a second chance to claim the same operation.
import { join, relative, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { preparePrivateSqlite } from "../private-files.ts";
import type { AuditLimit, AuditMetadata, AuditStore } from "./audit.ts";
import {
  ACTION_COLUMNS,
  AUDIT_TABLES,
  INSERT_ACTION,
  FINISH_ACTION,
  PAGE,
  parseText,
  readAction,
} from "./audit-sql.ts";

/** One transaction, with one statement of `work`'s. `timeoutMs` covers all of it. */
async function connected<T>(
  path: string,
  work: (db: DatabaseSync) => T,
  { timeoutMs }: AuditLimit = { timeoutMs: 5000 },
): Promise<T> {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const end = performance.now() + timeoutMs;
  preparePrivateSqlite(path);
  const db = new DatabaseSync(path);
  /** Runs a statement in the time left. SQLite waits for each lock anew, so each needs its own. */
  const within = <R>(statement: () => R): R => {
    const left = end - performance.now();
    if (left <= 0) {
      throw new Error("No time is left for the audit file.");
    }
    db.exec(`PRAGMA busy_timeout=${String(Math.floor(left))}`);
    return statement();
  };
  const step = (sql: string) => {
    within(() => {
      db.exec(sql);
    });
  };
  try {
    step("PRAGMA synchronous=FULL");
    // Serialize the check and upgrade across processes opening an older workspace.
    step("BEGIN IMMEDIATE");
    for (const statement of AUDIT_TABLES) {
      step(statement);
    }
    const found = within(() =>
      db.prepare("SELECT 1 FROM pragma_table_info('audit_action') WHERE name='metadata'").get(),
    );
    if (found === undefined) {
      step("ALTER TABLE audit_action ADD COLUMN metadata TEXT");
    }
    const result = within(() => work(db));
    // Closing before this takes the whole transaction back.
    step("COMMIT");
    return await Promise.resolve(result);
  } finally {
    db.close();
  }
}

const asText = (metadata: AuditMetadata | undefined) =>
  metadata === undefined ? null : JSON.stringify(metadata);

// SQLite treats $1 as a named parameter, not a positional one.
const positional = (sql: string) => sql.replaceAll(/\$\d+/gu, "?");

/** Audit names must not be committed alongside the client repo. Stack dataDir can be its parent. */
export function standaloneAudit(repoDir: string, dataDir: string): AuditStore | undefined {
  const fromRepo = relative(repoDir, join(dataDir, "audit"));
  return fromRepo.startsWith(`..${sep}`) ? localAudit(dataDir) : undefined;
}

export function localAudit(dataDir: string): AuditStore {
  const path = join(dataDir, "audit", "actions.sqlite");
  return {
    authorize: async ({ operation, command, person, surface, at, metadata }, limit) =>
      connected(
        path,
        (db) => {
          const insert = db.prepare(positional(INSERT_ACTION));
          return (
            insert.get(operation, command, person, surface, at, asText(metadata)) !== undefined
          );
        },
        limit,
      ),
    finish: async (operation, outcome, finished, metadata, limit) =>
      connected(
        path,
        (db) => {
          db.prepare(positional(FINISH_ACTION)).run(outcome, finished, asText(metadata), operation);
        },
        limit,
      ),
    list: async ({ before }) =>
      connected(path, (db) =>
        db
          .prepare(`SELECT ${ACTION_COLUMNS} FROM audit_action ${positional(PAGE)}`)
          .all(before?.at ?? "9999-12-31T23:59:59.999Z", before?.operation ?? "~")
          .map((row) => readAction(row, parseText)),
      ),
  };
}
