# 0114: Compare Snowflake build inputs by table

Date: 2026-12-26

## Status

Proposed. Amends the Snowflake parts of [0079](0079-build-only-what-changed-since-the-last-build.md),
[0086](0086-build-only-the-tables-a-load-affects.md) and
[0093](0093-check-only-affected-data-after-loads.md).

## Context

A source loads two tables. A change to one makes both share a new load ID.
Every report on either table then builds again. A count alone misses an
update in place. On Snowflake, even a run with no new rows used to recreate
every view. Reading each schema in turn and parsing a large project can take
longer than updating the one report that changed.

## Decision

- Before writing, read the catalog and Snowflake's
  [change token](https://docs.snowflake.com/en/sql-reference/functions/system_last_change_commit_time)
  in batches. Compare each source's physical tables by name, creation time,
  last DDL and token. Use the token only for equality. Only ordinary tables
  named without quotes in the target database qualify. An input without
  evidence selects its branch. So does a missing output, even a view.
- On a same-day automatic build, leave a view in place only with unchanged
  upstream inputs. Snowflake binds the columns of `select *` when the view
  is created. Leave unchanged seeds too. For a large client CSV that dbt
  compares by path, compare the file contents before any build writes.
- A snapshot still runs, as does a model that may read the warehouse while
  rendering or run its own hook. An author can set `meta.analytics_inputs_only`
  to the boolean `true` on a reviewed model or snapshot. This promises those
  reads use only its declared inputs or its own target and that the hooks
  maintain only that target. It does not vouch for a missing input, a custom
  materialization or a project edit.
- The usual project comparison and dbt's `state:modified+` still apply. With
  the packaged profile, a project that always parses the same files and
  settings into the same graph and configuration can opt into
  `SNOWFLAKE_DBT_STATIC_PARSE=1`. Compare a digest of the project and packages
  too. Only with an exact match and no previously skipped branch can the job
  check the live inventory against the kept graph first. Run only the
  installed inventory macro, never a template from the kept project. If
  every input is present, use that graph to plan the build. Return early
  only if the ordinary selector has no work, including tests. Otherwise run
  one dbt build, which still parses the project and checks for changes. Pair
  the unchanged parse with its new invocation ID so overlapping checks see a
  new build. Do not persist dbt's partial parse file: it can contain
  environment values.
- A manual build and the first build of each reporting day still build the
  project and run its tests. A failed write still invalidates the kept build.
  A load during a build still changes the next build's inputs.

## Consequences

- A single table update no longer rebuilds every report on a source. A merge
  that writes unchanged values can still change the token. Comparing full
  table contents after every load would itself read the data we want to skip.
- The job assumes exclusive ownership of the outputs it built. A writer that
  edits a model's rows outside dbt must request a manual build. A wrong
  promise or an undeclared read can leave a report stale until the next
  manual or daily build. Leave the options off when in doubt.
- Named connections, functions, custom project hooks and an unreadable
  inventory rule out an early finish. An incomplete inventory can cost one
  extra metadata read. A narrowed build asks dbt to populate its catalog cache
  for the selected resources only.
