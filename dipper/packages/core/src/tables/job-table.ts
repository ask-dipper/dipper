// The workflow engine was replaced by one table of jobs (concept/work.md). What it left behind is
// moved over. Work that changed nothing is queued again. Work that may have been partway through a
// change never is: a routine's or a function's is left as if its process had gone quiet, so the
// first look tells its owner and ends it as unknown. What a run started for itself isn't moved,
// since the run that started it says how that went.

/** The work that Dipper still does. Anything else that is open has nothing to run it. */
const STILL_DONE = `('command:function', 'command:routine.run', 'command:routine.task',
  'command:routine.check')`;
const OVER = "run.state IN ('done', 'failed', 'unknown', 'stopped')";
/** Whether a run, or one it started, may have changed something outside. */
const CHANGED = `(
    (run.state = 'running' AND run.began AND run.change)
    OR (NOT (${OVER}) AND EXISTS (
      SELECT 1 FROM run AS child WHERE child.parent = run.id AND child.change
        AND (child.state IN ('done', 'unknown') OR (child.state = 'running' AND child.began))
    ))
  )`;
/** Whether a routine's turn is under way, which the job then goes on waiting for. */
const IN_TURN = "jsonb_typeof(run.memo->'turn') = 'object'";
/** A saved function, whether it runs by itself or as what a routine runs. */
const SLOW = `(run.task = 'command:function' OR (run.task LIKE 'command:routine.%' AND EXISTS (
    SELECT 1 FROM routine WHERE run.origin = 'routine:' || routine.id
      AND (routine.task->>'name' LIKE 'function:%'
        OR routine.task->>'name' IN ('command:function.run', 'command:function.apply',
          'command:function.write'))
  )))`;

const ENDS = `CASE
    WHEN ${OVER} THEN CASE run.state WHEN 'stopped' THEN 'cancelled' ELSE run.state END
    WHEN run.stuck THEN 'failed'
    WHEN run.task NOT IN ${STILL_DONE} AND ${CHANGED} THEN 'unknown'
    WHEN run.task NOT IN ${STILL_DONE} OR (run.question IS NOT NULL AND run.yes IS NULL)
      THEN 'cancelled'
    WHEN ${IN_TURN} THEN 'queued'
    WHEN ${CHANGED} THEN 'running'
    ELSE 'queued' END`;

export const ONE_JOB_TABLE: readonly string[] = [
  `CREATE TABLE job (
    id text PRIMARY KEY, kind text NOT NULL, input jsonb NOT NULL, person text NOT NULL,
    origin text, status text NOT NULL, due timestamptz, attempts integer NOT NULL,
    slow boolean NOT NULL, changing boolean NOT NULL, progress jsonb, result jsonb, error text,
    holder text, lease timestamptz, created timestamptz NOT NULL, updated timestamptz NOT NULL,
    ended timestamptz, seq bigserial
  )`,
  `INSERT INTO job (id, kind, input, person, origin, status, due, attempts, slow, changing,
      progress, result, error, holder, lease, created, updated, ended)
    SELECT id, task, input, person, origin, ends,
      CASE WHEN ends IN ('queued', 'running') THEN now() END, 0, slow AND NOT in_turn,
      ends = 'running', CASE WHEN in_turn AND ends = 'queued' OR ended IS NOT NULL THEN memo END,
      result,
      CASE WHEN ended IS NOT NULL OR stuck THEN error
        WHEN ends = 'unknown' THEN 'Dipper was updated partway through this, so check what it did.'
        WHEN ends = 'cancelled' THEN 'Dipper was updated, and no longer does this.' END,
      CASE WHEN ends = 'running' THEN 'update' END,
      CASE WHEN ends = 'running' THEN 'epoch'::timestamptz END,
      created, CASE WHEN ended IS NULL THEN now() ELSE updated END,
      CASE WHEN ends NOT IN ('queued', 'running') THEN coalesce(ended, now()) END
    FROM (
      SELECT run.*, ${ENDS} AS ends, ${IN_TURN} AS in_turn, ${SLOW} AS slow
      FROM run WHERE parent IS NULL
    ) AS moved ORDER BY seq`,
  // What ended by this update, in the log. What goes on adds its own line when it ends.
  `INSERT INTO action_log (run, task, person, origin, at, what, via, error)
    SELECT job.id, job.kind, job.person, job.origin, now(),
      CASE job.status WHEN 'cancelled' THEN 'stopped' ELSE job.status END, 'clock', job.error
    FROM job JOIN run ON run.id = job.id
    WHERE run.ended IS NULL AND job.ended IS NOT NULL`,
  "DROP TABLE run",
  "CREATE INDEX job_due ON job (due, seq) WHERE ended IS NULL",
  "CREATE INDEX job_origin ON job (origin, created DESC, seq DESC) WHERE origin IS NOT NULL",
  "CREATE INDEX job_ended ON job (ended) WHERE ended IS NOT NULL",
  "CREATE INDEX job_person ON job (person, updated DESC, seq DESC)",
];
