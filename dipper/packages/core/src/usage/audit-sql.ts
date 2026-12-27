// The same schema on both durable backends. ISO instants sort identically, with operation
// breaking ties so paging never drops a second command that began in the same millisecond.
import { Value } from "typebox/value";
import { instant, type Queries } from "../db/sql.ts";
import { AuditAction, PAGE_SIZE, type AuditStore } from "./audit.ts";

export const AUDIT_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS audit_action (
 operation text PRIMARY KEY, command text NOT NULL, person text NOT NULL,
 surface text NOT NULL, at text NOT NULL, finished text,
 outcome text NOT NULL DEFAULT 'authorized'
 CHECK(outcome IN ('authorized','succeeded','failed','aborted','unknown')))`,
  "CREATE INDEX IF NOT EXISTS audit_newest ON audit_action(at,operation)",
];

export const INSERT_ACTION = `INSERT INTO audit_action (operation,command,person,surface,at,metadata)
 VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (operation) DO NOTHING RETURNING operation`;
export const FINISH_ACTION = `UPDATE audit_action SET outcome=$1, finished=$2
 WHERE operation=$3 AND outcome='authorized'`;
export const PAGE = `WHERE (at,operation) < ($1,$2) ORDER BY at DESC,operation DESC LIMIT ${String(PAGE_SIZE)}`;

// run.answer and run.settle already guard the transition and append a line in the same
// transaction. A settlement also wakes failed parents, whose lines carry no outcome.
// Project only the actual decision, never the run input, question, note or result.
const ACTIONS = `SELECT * FROM (
 SELECT operation,command,person,surface,at,finished,outcome,metadata FROM audit_action
 UNION ALL
 SELECT 'work:' || seq::text, CASE WHEN what='settled' THEN 'run.settle' ELSE 'run.answer' END,
 by, 'work', ${instant("at")}, ${instant("at")}, 'succeeded', null
 FROM run_log WHERE by IS NOT NULL AND
   (what IN ('agreed','declined') OR (what='settled' AND outcome IS NOT NULL))
 ) actions ${PAGE}`;

/** Absence of metadata on old rows should not change their public shape. */
export function readAction(row: unknown): AuditAction {
  if (typeof row === "object" && row !== null && "metadata" in row) {
    const { metadata, ...action } = row;
    // SQLite stores JSON as text. Postgres returns the parsed object.
    const details: unknown = typeof metadata === "string" ? JSON.parse(metadata) : metadata;
    return Value.Parse(AuditAction, details === null ? action : { ...action, metadata: details });
  }
  return Value.Parse(AuditAction, row);
}

export function sqlAudit(sql: Queries): AuditStore {
  return {
    includesWorkDecisions: true,
    authorize: async ({ operation, command, person, surface, at, metadata }) =>
      (await sql.query(INSERT_ACTION, [operation, command, person, surface, at, metadata ?? null]))
        .rows.length === 1,
    finish: async (operation, outcome, finished) => {
      await sql.query(FINISH_ACTION, [outcome, finished, operation]);
    },
    list: async ({ before }) =>
      (
        await sql.query(ACTIONS, [
          before?.at ?? "9999-12-31T23:59:59.999Z",
          before?.operation ?? "~",
        ])
      ).rows.map(readAction),
  };
}
