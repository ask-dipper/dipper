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
- Normally dbt compares a fresh parse with the last build. With the packaged
  profile, a project that always parses the same files and settings into the
  same graph and configuration can opt into `SNOWFLAKE_DBT_STATIC_PARSE=1`.
  Compare the project, its installed packages, settings, namespace and dbt
  versions. Only with an exact match and no previously skipped branch can
  the job check live inputs against the kept graph first. Inventory runs only
  the installed macro and must find every input. Return early only if the
  selector has no work, including tests.
- Keep Snowflake build state on a volume private to transformations. A parsed
  manifest contains executable Jinja. Verify its checksum against the build
  record and use only the uncompiled parse. Compare its Jinja graph, node
  configurations and test arguments before and after restoring it. If JSON
  changes them, allow selection only. When they match, a same-day automatic
  build with work can pass that graph to dbt in a fresh process. Rebuild the
  Jinja graph and refresh invocation metadata. For unit tests other than
  inline dictionary rows, package seeds, a selected seed or shared storage,
  let dbt parse again. Do not persist dbt's partial
  parse file: it can contain environment values.
- A manual build reloads the whole project. The first automatic build of
  each reporting day parses and runs all models, snapshots and tests. With
  the same static project, keep its CSV seeds if all are present and none
  requires work. A failed write still invalidates the kept build. A load
  during a build still changes the next build's inputs.

## Consequences

- A single table update no longer rebuilds every report on a source. A merge
  that writes unchanged values can still change the token. Comparing full
  table contents after every load would itself read the data we want to skip.
- When dbt uses the kept graph, `state:modified+` compares it to itself.
  The file and settings comparison is the only edit check. A project whose
  parse reads the clock, a file outside the project and its installed
  packages or a variable indirectly must not opt in.
- The job assumes exclusive ownership of the outputs it built. A writer that
  edits a model's rows outside dbt must request a manual build. A wrong
  promise or an undeclared read can leave a report stale until the next
  manual or daily build. Leave the options off when in doubt.
- Named connections, functions, custom project hooks and an unreadable
  inventory rule out an early finish. An incomplete inventory can cost one
  extra metadata read. A narrowed build asks dbt to populate its catalog cache
  for the selected resources only.
