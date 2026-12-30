// A local, read-only check before or after stack.migrate. Work in one snapshot even if writes
// haven't stopped. Never return an ID, message or schema path: those can all contain private words.
// The one exception is the path of a term file that has to be fixed by hand. stack.migrate runs this
// only for the local CLI, whose operator can open the folder anyway.
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { brandHomeProblem, brandProblem, noteHome } from "../brand-context.ts";
import type { Queries, Sql } from "../db/sql.ts";
import { eventProblem } from "../events/document.ts";
import { preferenceProblem } from "../memory/document.ts";
import { noteProblem } from "../notes/document.ts";
import { Evidence } from "../notes/schema.ts";
import { legacyTerms, type LegacyTerm } from "../terms/history.ts";
import { CHANGES } from "./changes.ts";
import { TERM_NOTES, termHomeProblem, termReadProblem, termToFix, tooLong } from "./term-notes.ts";

const Issue = Type.Object({
  kind: Type.Enum(["note", "event", "preference", "brand", "term"]),
  code: Type.String({
    description:
      "title_derived means review the displayed title. Investigate all other codes before upgrading.",
  }),
  count: Type.Integer(),
});
type Issue = Static<typeof Issue>;

export const ContextCheck = Type.Object({
  checked: Type.Integer({
    description:
      "Stored rows checked, including past revisions and both a current preference and its history. Before the update that turns them into notes, it also counts each version of each term.",
  }),
  issues: Type.Array(Issue),
  termProblem: Type.Optional(
    Type.String({
      description:
        "With unreadable_terms, the first of the client repo's term files to fix, with general advice and never what it says. Fix it and check again for the next.",
    }),
  ),
});
type Report = Static<typeof ContextCheck>;

function record(report: Report, kind: Issue["kind"], code: string | undefined): void {
  report.checked += 1;
  if (code === undefined) {
    return;
  }
  const issue = report.issues.find((item) => item.kind === kind && item.code === code);
  if (issue) {
    issue.count++;
  } else {
    report.issues.push({ kind, code, count: 1 });
  }
}

/** Bound the words in memory at once. Each SELECT is fixed here, never supplied by the caller. */
async function scan<T extends TSchema>(
  tx: Queries,
  report: Report,
  kind: Issue["kind"],
  query: string,
  schema: T,
  problem: (row: Static<T>) => string | undefined,
): Promise<void> {
  await tx.query(`DECLARE documents NO SCROLL CURSOR FOR ${query}`);
  for (;;) {
    const { rows } = await tx.query("FETCH 100 FROM documents");
    if (!rows.length) {
      break;
    }
    for (const row of rows) {
      record(report, kind, Value.Check(schema, row) ? problem(row) : "bad_shape");
    }
  }
  await tx.query("CLOSE documents");
}

// JSON field access also works on the old schema, where the row has no document column.
const document = Type.Union([Type.String(), Type.Null()]);
const notes = `SELECT r.body,r.evidence, e.note IS NOT NULL AS erased
  FROM note_revision r LEFT JOIN note_erasure e USING (workspace,note)`;
const Note = Type.Object({
  body: Type.Unknown(),
  evidence: Type.Unknown(),
  erased: Type.Boolean(),
});
const Redacted = Type.Object({ text: Type.Literal("") }, { additionalProperties: false });
function inspectNote({ body, evidence, erased }: Static<typeof Note>): string | undefined {
  if (erased) {
    return Value.Check(Redacted, body) && evidence === null ? undefined : "erasure_incomplete";
  }
  if (evidence !== null && !Value.Check(Evidence, evidence)) {
    return "bad_evidence";
  }
  return noteProblem(body);
}

// Skip the rows set aside by the old events.yaml import, as event history does.
const events = `WITH versions AS (
  SELECT event,count(*) AS n,max(seq) AS last FROM business_event_revision GROUP BY event
) SELECT r.slug,r.reported_at,r.body,to_jsonb(r)->>'document' AS document,r.removed,
    CASE WHEN v.n IS NULL THEN 'missing_revision'
         WHEN r.seq=v.last AND e.version<>v.n THEN 'version_mismatch' END AS problem
  FROM business_event e LEFT JOIN versions v ON v.event=e.id
  LEFT JOIN business_event_revision tip ON tip.seq=v.last
  LEFT JOIN business_event_revision r ON r.event=e.id
  WHERE v.n IS NULL OR tip.removed=e.removed`;
const EventRow = Type.Object({
  slug: document,
  reported_at: document,
  body: Type.Unknown(),
  document,
  removed: Type.Union([Type.Boolean(), Type.Null()]),
  problem: document,
});
function inspectEvent(row: Static<typeof EventRow>, groups: readonly string[]): string | undefined {
  if (row.problem !== null) {
    return row.problem;
  }
  if (row.removed === true) {
    return row.body === null && row.document === null ? undefined : "bad_shape";
  }
  const { slug, reported_at } = row;
  if (slug === null || reported_at === null) {
    return "bad_shape";
  }
  return eventProblem({ ...row, slug, reported_at }, groups);
}

const brand = `SELECT text,to_jsonb(b)->>'document' AS document FROM brand_context b`;
const Kept = Type.Object({ kept: Type.Boolean() });
const BRAND_KEPT = "SELECT to_regclass('brand_context') IS NOT NULL AS kept";
const BrandRow = Type.Object({ text: Type.String(), document });

const preferences = `WITH history AS (
  SELECT workspace,person,category,min(revision) AS oldest,max(revision) AS newest,count(*) AS n
    FROM personal_preference_revision GROUP BY workspace,person,category
) SELECT p.category,p.value,to_jsonb(p)->>'document' AS document,
    CASE WHEN h.newest IS NULL THEN 'missing_revision'
         WHEN h.oldest<>1 OR h.newest<>h.n OR p.revision<>h.newest THEN 'version_mismatch'
         WHEN b.person IS NOT NULL THEN 'blocked_but_present' END AS problem
  FROM personal_preference p LEFT JOIN history h USING (workspace,person,category)
    LEFT JOIN personal_preference_block b USING (workspace,person,category)
  UNION ALL SELECT r.category,r.value,to_jsonb(r)->>'document',
    CASE WHEN p.person IS NULL THEN 'orphan_revision'
         WHEN r.action='updated' AND r.previous_value IS NULL AND to_jsonb(r)->>'document' IS NULL THEN 'missing_revision' END
  FROM personal_preference_revision r LEFT JOIN personal_preference p USING (workspace,person,category)`;
const PreferenceRow = Type.Object({
  category: Type.String(),
  value: Type.String(),
  document,
  problem: document,
});

/** Gone once the brand context is a note, which the note check covers. */
async function inspectBrand(tx: Queries, context: Report, access: string): Promise<void> {
  const { kept } = Value.Parse(Kept, (await tx.query(BRAND_KEPT)).rows[0]);
  if (!kept) {
    return;
  }
  await scan(tx, context, "brand", brand, BrandRow, brandProblem);
  const problem = await brandHomeProblem(tx, noteHome(access).workspace);
  if (problem !== undefined) {
    context.issues.push({ kind: "brand", code: problem, count: 1 });
  }
}

async function inspect(tx: Queries, context: Report, access: string): Promise<void> {
  const groups = listGroups(access);
  await scan(tx, context, "note", notes, Note, inspectNote);
  await inspectBrand(tx, context, access);
  await scan(tx, context, "event", events, EventRow, (row) => inspectEvent(row, groups));
  await scan(
    tx,
    context,
    "preference",
    preferences,
    PreferenceRow,
    (row) => row.problem ?? preferenceProblem(row),
  );
}

/** What would stop the update from turning the client repo's terms into notes. */
async function inspectTerms(tx: Queries, context: Report, repoDir: string): Promise<void> {
  let terms: readonly LegacyTerm[];
  try {
    terms = await legacyTerms(repoDir);
  } catch (error) {
    context.issues.push({ kind: "term", code: termReadProblem(error), count: 1 });
    const problem = termToFix(error);
    if (problem !== undefined) {
      context.termProblem = problem;
    }
    return;
  }
  if (terms.length === 0) {
    return;
  }
  context.checked += terms.reduce((sum, { versions }) => sum + versions.length, 0);
  const counts = {
    too_long: terms.filter(tooLong).length,
    incomplete_history: terms.filter(({ incomplete }) => incomplete === true).length,
  };
  for (const [code, count] of Object.entries(counts)) {
    if (count > 0) {
      context.issues.push({ kind: "term", code, count });
    }
  }
  const { workspace } = noteHome(await readAccessFile(repoDir));
  const problem = await termHomeProblem(tx, workspace);
  if (problem !== undefined) {
    context.issues.push({ kind: "term", code: problem, count: 1 });
  }
}

const Version = Type.Object({ version: Type.Integer() });
const Tables = Type.Object({ numbered: Type.Boolean(), written: Type.Boolean() });
const present = `SELECT to_regclass('schema_version') IS NOT NULL AS numbered,
  coalesce(to_regclass('note_revision'),to_regclass('business_event_revision'),
    to_regclass('brand_context'),to_regclass('personal_preference')) IS NOT NULL AS written`;

/** Before the database ever held context, only the client repo's terms are left to check. A partial schema must
 * fail closed: saying zero rows were broken there could be mistaken for a successful upgrade. */
export async function checkContext(
  sql: Sql,
  repoDir: string | undefined,
): Promise<{ from: number; to: number; context: Report }> {
  return sql.transaction(async (tx) => {
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const { numbered, written } = Value.Parse(Tables, (await tx.query(present)).rows[0]);
    const from = numbered
      ? Value.Parse(Version, (await tx.query("SELECT version FROM schema_version")).rows[0]).version
      : 0;
    const context: Report = { checked: 0, issues: [] };
    if (written) {
      if (repoDir === undefined) {
        throw new Error("The context check needs access.yaml.");
      }
      await inspect(tx, context, await readAccessFile(repoDir));
    }
    // The files stay after the update, which reads them once.
    if (repoDir !== undefined && from <= CHANGES.indexOf(TERM_NOTES)) {
      await inspectTerms(tx, context, repoDir);
    }
    const key = (item: Issue) => `${item.kind}:${item.code}`;
    context.issues.sort((a, b) => key(a).localeCompare(key(b), "en"));
    return { from, to: from, context };
  });
}
