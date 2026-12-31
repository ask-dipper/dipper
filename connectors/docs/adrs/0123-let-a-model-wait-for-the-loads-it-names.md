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
- a test of the model that fails, or that never ran, leaves it due too, so a
  later build can't end green on rows a test refused;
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
it. The rule isn't refused for an interval longer than that number: each build
measures the gap there really is, and a tool that previews a rule can compare
the two beforehand.

**A model downstream of a waiting one has a gap too.** Attribution that waited
two days hands two days of rows over at once, also to an incremental model that
was built every day. So each model's progress names the waiting models it read
through and when each had last read, and its own gap starts there once they
move on. That needs `reread_days` for every incremental model downstream.
Without it the rule upstream isn't applied, and the report names the reason.

**Only a build for what changed leaves a model waiting.** One that the sensor
or a time of day starts, or that publishes a change, holds back each model whose rule isn't met, with the tests
that read it. Everything else builds as before, and nothing reaches a model
through one that waits. What other builds do is fixed:

| Build | A model with a rule |
| --- | --- |
| After loads, or at a rule's time | waits, unless a line below applies |
| First build, or its table is gone | is built |
| Its SQL, anything upstream of it, a macro or a project setting changed | is built, since its rows no longer match its definition |
| Started by a person, or of a commit. Running an automatic build again is still automatic | is built, and has then read everything loaded |
| Publishes a change, tagged `analytics/dbt-scope=changes` | goes by the lines above: it is built if the change touches it, and waits otherwise |
| Full refresh after a history load, where a client opted in | is built |
| Its rule was removed while it waited | is built by the next build |

A history load on its own meets no rule. So a client that wants loaded history
in a waiting model at once starts a build.

**One file remembers what each model read.** `refresh.json`, beside the kept
build, holds for each stored model the instant its last successful build began
to read, a digest of its definition then, what it read through, and whether a
test has yet to pass. A build changes only the entries of
the models it built, so a restart, a failed build or a build of the rest of the
project takes nothing from a waiting model. When the file is missing, the
[0122](0122-report-what-each-build-did-to-each-model.md) ledger says when the
model last read, and the model is built once.

**A gap longer than `reread_days` stops the model, whoever starts the build.**
It is rebuilt whole when its project sets `meta: {history_rebuildable: true}`
and doesn't protect it with `full_refresh: false`, the promise
[0120](0120-refresh-incremental-models-once-after-loading-history.md)
already uses. Otherwise it stays as it is and due, and the report says what to
do. A build a person started then fails, after building the rest, because they
asked for that model too, and so does one that publishes a change to it. Removing the rule doesn't lift the stop: the gap is
in the data. The gap is counted to four hours after the build begins, the
longest one may take, because SQL that counts days back from now does so when
its model runs. A model with a rule of its own that was built from a stopped one
is due again once that one has been built.

**Rebuilds come after the main build, in the order of the graph.** A model that
is rebuilt whole must read inputs that are up to date, and nothing may read it
before. So the main build leaves it out with everything downstream. Then dbt
runs once for each group of such models that no other one stands before, and
once for what reads only finished ones. When one of these commands fails, those
after it don't run and their models stay due.

**A rule that can't be kept isn't applied, and says so.** Holding a model back
needs a remembered read and a build that may leave nodes out. So a rule isn't
applied without `ANALYTICS_DBT_STATE_PATH`, with a default selector (dbt
replaces it by the selection that leaves a model out), with a setting that
can't be compared, for a view or a microbatch model, for a table Snowflake's inventory
doesn't list, or when the
project's own `on-run-end` hook reads the run's results. Such a hook may take a
partial build for a whole one. One that allows for it says so with the comment
`{# reads partial builds #}`. The model then builds after any load, as without
a rule, because old data is the worse surprise, and every report names the
problem.

`contract.json` publishes the entry's schema, example rules and the reasons a
report gives, under `dbt_jobs.model_refresh`. The examples come from the worked
decisions in
[`refresh_cases.json`](../../packages/transformations/tests/refresh_cases.json),
which test the code here. Its `enforced` flag says that builds keep the rules.

## Alternatives

- **dbt tags or `meta` on the model.** The rule would sit in SQL files, change
  the model's definition and so rebuild it, and need a dbt parse to read.
- **A schedule per model as a job of its own.** Two builds could write the same
  project at once, and each would need its own copy of the rules for tests,
  history and coverage.
- **Failing every automatic build while a model is stopped.** The rest of the
  project is fine, and a client's alerts would repeat every 15 minutes. The
  report carries it instead.
- **Counting each load that succeeded as consumed.** It needs a list per model
  that must survive restarts. One instant per model says the same.

## Consequences

- Without an entry nothing changes for a model.
- A waiting model and everything built from it serve older data on purpose.
  Their freshness must say so, and a model that joins the waiting path with a
  direct one holds one load's data at two ages.
- The report's `loaded` is null on Snowflake. What is kept there to compare
  inputs is a change token, which isn't a time ([0117](0117-compare-snowflake-build-inputs-by-table.md)).
- A test that compares a waiting model with another runs only when the waiting
  model is built.
- A load that ends while a build reads its inputs may be read by that build and
  still make the model due once more. One extra build is better than a lost one.
- On Snowflake, a client with a rule loses the shortcut that ends an idle build
  without starting dbt ([0117](0117-compare-snowflake-build-inputs-by-table.md)).
- An older toolkit refuses the setting and doesn't know what waited, so going
  back needs the rules removed, and a build that passes, first.
- A wrong `reread_days` can still lose rows. The number is a statement by the
  client, checked against the rule's interval and never guessed.
