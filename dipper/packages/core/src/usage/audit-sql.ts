// Commands and changes in other tools, as lines of the one log. The kernel adds its own lines about
// work (kernel/sql.ts). A command has one line as it begins and one as it ends, and no line is ever
// changed, so the database refuses a second beginning or a second end.
import Type from "typebox";
import { Value } from "typebox/value";
import { instant, rowsOf, type Sql } from "../db/sql.ts";
import {
  type AuditAction,
  AuditBase,
  AuditMetadata,
  Entry,
  PAGE_SIZE,
  type AuditStore,
} from "./audit.ts";
import { OutsideChange } from "./outside-change.ts";

const BEGIN = `INSERT INTO action_log (run, task, person, by, via, at, what, part_of, details, shown)
 VALUES ($1, $2, $3, $3, $4, $5, 'began', $6, $7, $8) ON CONFLICT DO NOTHING RETURNING run`;
const END = `INSERT INTO action_log (run, task, person, by, via, part_of, at, what, details, outcome)
 SELECT run, task, person, by, via, part_of, $2, $3, $4, $5 FROM action_log
 WHERE run = $1 AND what = 'began' ON CONFLICT DO NOTHING`;

/** The line a command or a change ended with. `run` never starts r_ for either (kernel/runs.ts). */
const ENDED = `LEFT JOIN action_log ended ON ended.run = began.run AND ended.what <> 'began'`;
const BEGAN = `began.what = 'began' AND left(began.run, 2) <> 'r_'`;

// The yes was to the work itself, or to the work that started it, whose id is this one's first part.
const APPROVAL = `(SELECT 'work:' || yes.seq FROM action_log yes
   WHERE yes.what = 'agreed' AND yes.run IN (began.part_of, regexp_replace(began.part_of, '[.][^.]*$', ''))
   ORDER BY yes.seq DESC LIMIT 1)`;

// run.answer and run.settle already guard the transition and append a line in the same
// transaction. A settlement also wakes failed parents, whose lines carry no outcome.
// Show only the actual decision, never the run input, question, note or result.
const PAGE = `WHERE (at, operation) < ($1, $2) ORDER BY at DESC, operation DESC LIMIT ${String(PAGE_SIZE)}`;
const ACTIONS = `SELECT * FROM (
 SELECT began.run AS operation, substr(began.task, 9) AS command, began.person, began.via AS surface,
   ${instant("began.at")} AS at, ${instant("ended.at")} AS finished, ended.what AS outcome,
   ${APPROVAL} AS approval, null AS run, coalesce(ended.details, began.details) AS metadata
 FROM action_log began ${ENDED} WHERE ${BEGAN} AND began.task LIKE 'command:%'
 UNION ALL
 SELECT 'work:' || seq::text, CASE WHEN what='settled' THEN 'run.settle' ELSE 'run.answer' END,
   by, 'work', ${instant("at")}, ${instant("at")}, 'done', null, run, null
 FROM action_log WHERE left(run, 2) = 'r_' AND by IS NOT NULL AND
   (what IN ('agreed','declined') OR (what='settled' AND outcome IS NOT NULL))
 ) actions ${PAGE}`;

const ENTRIES = `SELECT DISTINCT ON (run) run AS id, task, person, by, ${instant("at")} AS at,
   (SELECT yes.by FROM action_log yes WHERE yes.run = log.run AND yes.what = 'agreed'
     ORDER BY yes.seq DESC LIMIT 1) AS "approvedBy"
 FROM action_log log WHERE run = ANY($1) ORDER BY run, seq`;
/** A change in another tool, made by a function or by a call of an MCP server's tool. */
const TOOL = "tool:";
const changed = (task: string): string => `(${task} LIKE 'function:%' OR ${task} LIKE '${TOOL}%')`;
const CHANGES = `SELECT began.run AS id, ${instant("began.at")} AS at, began.person,
   CASE WHEN began.task LIKE 'function:%' THEN substr(began.task, 10) END AS function,
   began.details->>'connection' AS connection,
   coalesce(began.details->>'service', 'connection') AS service,
   began.shown AS request, coalesce(ended.what, 'unknown') AS state,
   (ended.details->>'status')::int AS status, ended.outcome AS answer
 FROM action_log began ${ENDED} WHERE ${BEGAN} AND ${changed("began.task")}
   AND ($1::text IS NULL OR began.details->>'connection' = $1)
 ORDER BY began.seq DESC LIMIT $2`;
const CLEAR_CHANGES = `UPDATE action_log SET shown = NULL, outcome = NULL
 WHERE left(run, 2) <> 'r_' AND ${changed("task")} AND at < $1
   AND (shown IS NOT NULL OR outcome IS NOT NULL) RETURNING what`;
const Cleared = Type.Object({ what: Type.String() });

export function readAction(row: unknown): AuditAction {
  if (typeof row !== "object" || row === null || !("metadata" in row)) {
    throw new Error("Missing audit columns.");
  }
  const { metadata, ...rest } = row;
  // Only outcome and finished are ever null. Without a link, the row leaves it out.
  const action: unknown = Object.fromEntries(
    Object.entries(rest).filter(
      ([name, value]) => value !== null || (name !== "approval" && name !== "run"),
    ),
  );
  if (!Value.Check(AuditBase, action)) {
    throw new Error("Invalid audit action.");
  }
  if (metadata === null) {
    return action;
  }
  // A corrupt or newer detail must not hide this operation or unrelated actions on its page.
  // Postgres hands over JSON it already read, so a string is damage.
  return { ...action, metadata: Value.Check(AuditMetadata, metadata) ? metadata : "unreadable" };
}

export function sqlAudit(sql: Pick<Sql, "query">): AuditStore {
  return {
    authorize: async ({ operation, command, person, surface, at, partOf, metadata }, limit) => {
      const about = [operation, `command:${command}`, person, surface, at];
      const values = [...about, partOf ?? null, metadata ?? null, null];
      return (await sql.query(BEGIN, values, limit)).rows.length === 1;
    },
    finish: async (operation, outcome, finished, metadata, limit) => {
      await sql.query(END, [operation, finished, outcome, metadata ?? null, null], limit);
    },
    list: async ({ before }) =>
      (
        await sql.query(ACTIONS, [
          before?.at ?? "9999-12-31T23:59:59.999Z",
          before?.operation ?? "~",
        ])
      ).rows.map((row) => readAction(row)),
    entries: async (ids) => rowsOf(Entry, (await sql.query(ENTRIES, [ids])).rows),
    addChange: async (change) => {
      const { id, person, surface, at, partOf, connection, service, request } = change;
      const task =
        change.function === null ? `${TOOL}${connection}` : `function:${change.function}`;
      const about = [id, task, person, surface, at];
      await sql.query(BEGIN, [...about, partOf ?? null, { connection, service }, request]);
    },
    endChange: async (id, at, { state, status, answer }) => {
      await sql.query(END, [id, at, state, { status }, answer]);
    },
    changes: async ({ connection, limit }) =>
      rowsOf(OutsideChange, (await sql.query(CHANGES, [connection ?? null, limit])).rows),
    clearChanges: async (before) =>
      rowsOf(Cleared, (await sql.query(CLEAR_CHANGES, [before])).rows).filter(
        ({ what }) => what === "began",
      ).length,
  };
}
