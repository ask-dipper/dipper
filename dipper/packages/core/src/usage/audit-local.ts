// Only for a standalone workspace with no configured Postgres. Never switch stores on an
// outage: that would give a retry a second chance to claim the same operation.
import { join, relative, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { preparePrivateSqlite } from "../private-files.ts";
import type { AuditMetadata, AuditStore } from "./audit.ts";
import {
  ACTION_COLUMNS,
  AUDIT_TABLES,
  INSERT_ACTION,
  FINISH_ACTION,
  PAGE,
  parseText,
  readAction,
} from "./audit-sql.ts";

async function connected<T>(path: string, work: (db: DatabaseSync) => T): Promise<T> {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  preparePrivateSqlite(path);
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec("PRAGMA synchronous=FULL");
    for (const statement of AUDIT_TABLES) {
      db.exec(statement);
    }
    // Serialize the check and upgrade across processes opening an older workspace.
    db.exec("BEGIN IMMEDIATE");
    if (
      db.prepare("SELECT 1 FROM pragma_table_info('audit_action') WHERE name='metadata'").get() ===
      undefined
    ) {
      db.exec("ALTER TABLE audit_action ADD COLUMN metadata TEXT");
    }
    db.exec("COMMIT");
    return await Promise.resolve(work(db));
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
    authorize: async ({ operation, command, person, surface, at, metadata }) =>
      connected(path, (db) => {
        const insert = db.prepare(positional(INSERT_ACTION));
        return insert.get(operation, command, person, surface, at, asText(metadata)) !== undefined;
      }),
    finish: async (operation, outcome, finished, metadata) =>
      connected(path, (db) => {
        db.prepare(positional(FINISH_ACTION)).run(outcome, finished, asText(metadata), operation);
      }),
    list: async ({ before }) =>
      connected(path, (db) =>
        db
          .prepare(`SELECT ${ACTION_COLUMNS} FROM audit_action ${positional(PAGE)}`)
          .all(before?.at ?? "9999-12-31T23:59:59.999Z", before?.operation ?? "~")
          .map((row) => readAction(row, parseText)),
      ),
  };
}
