// Inbox requests were removed. The runs they allowed that haven't ended are closed, so none runs
// after the upgrade. One that may have begun its change is unknown, for a person to settle. Their
// items and words stay, and no other kind of run is touched.
export const CLOSE_REQUEST_RUNS = [
  `WITH closing AS (
    SELECT id, CASE WHEN (state = 'running' AND began)
        OR (jsonb_typeof(memo) = 'array' AND memo <> '[]'::jsonb)
      THEN 'unknown' ELSE 'stopped' END AS ends
    FROM run WHERE task = 'command:in_order' AND state IN ('ready', 'running', 'waiting')
    FOR UPDATE
  ), closed AS (
    UPDATE run SET state = closing.ends,
      error = CASE closing.ends
        WHEN 'unknown' THEN 'Inbox requests were removed partway through this one, so check what it did.'
        ELSE 'Inbox requests were removed, so it won''t run.' END,
      due = NULL, holder = NULL, lease = NULL, began = false, stuck = false, poked = false,
      ended = now(), updated = now()
    FROM closing WHERE run.id = closing.id
    RETURNING run.id, run.task, run.person, run.origin, run.state, run.error
  )
  INSERT INTO action_log (run, task, person, origin, at, what, via, error)
    SELECT id, task, person, origin, now(), state, 'clock', error FROM closed`,
];
