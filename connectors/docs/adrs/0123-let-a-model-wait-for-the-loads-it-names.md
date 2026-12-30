# 0123: Let a model wait for the loads it names

Date: 2026-12-30

## Status

Proposed. Extends
[0079](0079-build-only-what-changed-since-the-last-build.md),
[0086](0086-build-only-the-tables-a-load-affects.md) and
[0122](0122-report-what-each-build-did-to-each-model.md).

## Context

A build after loads builds every model that reads what a load wrote. That is
right for a sales table fed by orders every 15 minutes. It is wasteful for an
attribution table that reads those orders and a touchpoint file that arrives
once a day: it is rebuilt all day long and says little new until the file
lands.

Three things are easily mixed up:

- **What a model reads.** Its SQL says so, and lineage must keep saying so.
- **What makes it due.** Today, any new load of anything it reads.
- **How old its data may get.** A promise to readers. It starts nothing.

Taking orders out of the SQL, slowing the orders load, or tagging models by
hand would each change the wrong one of the three.

## Decision

**A client may say what makes a stored model due, in `client.yaml`.** The entry
is keyed by the model's name in dbt:

```yaml
dbt:
  build_after_loads: true
  model_refresh:
    fct_attribution:
      after: [touchpoints_load]
      max_age_hours: 30
    fct_plan:
      at: "06:00"
      weekdays: [1, 2, 3, 4, 5]
    fct_events:
      after: [touchpoints_load]
      reread_days: 4
```

| Setting | Says |
| --- | --- |
| none | Automatic: due after a new load of anything it reads, as before |
| `after` | due once each scheduled refresh of this load succeeds; with several, once all of them have for the same date |
| `at`, `weekdays` | due at a time of day in the reporting time zone |
| `max_age_hours` | how old its data may get; checks a rule, starts nothing |
| `reread_days` | how many days of changed rows an incremental model's own SQL reads again |

**A due model reads the newest data of everything it reads.** The rule never
filters inputs. When attribution is built after touchpoints, it includes every
order loaded by then.

**A period is met once, by its scheduled time.** For one load, a period is one
scheduled refresh. For several, it is one date in the reporting time zone, so
each must refresh at most once a date. For a time of day, it is one date. A
refresh belongs to the time it was scheduled for: a success after midnight, by a
retry, still completes the day before. The first success counts, and running
the same refresh again adds nothing. Only the load's regular refresh counts:
not an audit, a repair, a history load or a new load a person started. Running
a failed refresh again does count, for the time it was scheduled.

**A model is due while a period was met after its last successful build began
to read.** So the only progress to remember is that instant for each model. It
follows that:

- a build that fails leaves the model due, and so does one that is killed;
- several periods met during a long build or an outage need one build, since a
  build reads everything there is;
- an event seen twice changes nothing;
- a read nobody recorded makes the last met period due, since one build too
  many loses no data.

A load that succeeds more than 14 days after its scheduled time meets nothing.
A period that was met stays due however long its builds then fail.

**Clock changes follow Dagster's schedules.** A time of day the clocks skip is
due at the first minute after. One they repeat is due once, at its second pass.

**An incremental model never catches up over a gap longer than it reads
again.** Its SQL looks back a fixed number of days, and rows older than that
would be left out without an error. Nothing in dbt's files says that number for
certain, so `reread_days` is required, and the person who knows the SQL gives
it.

`contract.json` publishes the entry's schema and example rules under
`dbt_jobs.model_refresh`. The rules come from the worked decisions in
[`refresh_cases.json`](../../packages/transformations/tests/refresh_cases.json),
which test the code here.
Its `enforced` flag says whether a build holds models to their rules. Until it
does, `client.yaml` refuses the setting, so no rule can look active and do
nothing.

## Alternatives

- **dbt tags or `meta` on the model.** The rule would sit in SQL files, change
  the model's definition and so rebuild it, and need a dbt parse to read.
- **A schedule per model as a job of its own.** Two builds could write the same
  project at once, and each would need its own copy of the rules for tests,
  history and coverage.
- **Counting each load that succeeded as consumed.** It needs a list per model
  that must survive restarts. One instant per model says the same.

## Consequences

- Without an entry nothing changes for a model.
- A waiting model and everything built from it serve older data on purpose.
  Their freshness must say so, and a model that joins the waiting path with a
  direct one holds one load's data at two ages.
- A wrong `reread_days` can still lose rows. The number is a statement by the
  client, checked against the rule's interval and never guessed.
