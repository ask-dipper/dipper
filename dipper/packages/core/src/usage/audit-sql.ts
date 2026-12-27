// The same schema on both durable backends. ISO instants sort identically, with operation
// breaking ties so paging never drops a second command that began in the same millisecond.
import { Value } from "typebox/value";
import { instant, type Queries } from "../db/sql.ts";
import { type AuditAction, AuditBase, AuditMetadata, PAGE_SIZE, type AuditStore } from "./audit.ts";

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
export const ACTION_COLUMNS = "operation,command,person,surface,at,finished,outcome,metadata";
const ACTIONS = `SELECT * FROM (
 SELECT ${ACTION_COLUMNS} FROM audit_action
 UNION ALL
 SELECT 'work:' || seq::text, CASE WHEN what='settled' THEN 'run.settle' ELSE 'run.answer' END,
 by, 'work', ${instant("at")}, ${instant("at")}, 'succeeded', null
 FROM run_log WHERE by IS NOT NULL AND
   (what IN ('agreed','declined') OR (what='settled' AND outcome IS NOT NULL))
 ) actions ${PAGE}`;

// A corrupt or newer detail must not hide this operation or unrelated actions on its page.
function detailsOf(raw: unknown): AuditMetadata | "unreadable" {
  try {
    const details: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Value.Check(AuditMetadata, details) ? details : "unreadable";
  } catch {
    return "unreadable";
  }
}

export function readAction(row: unknown): AuditAction {
  if (typeof row !== "object" || row === null || !("metadata" in row)) {
    throw new Error("Missing audit columns.");
  }
  const { metadata, ...action } = row;
  if (!Value.Check(AuditBase, action)) {
    throw new Error("Invalid audit action.");
  }
  return metadata === null ? action : { ...action, metadata: detailsOf(metadata) };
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
