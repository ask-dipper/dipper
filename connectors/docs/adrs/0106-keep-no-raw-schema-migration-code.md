# 0106: Keep no raw schema migration code

Date: 2026-12-25

## Status

Accepted under the owner's request of 2026-12-25 to cut code that costs upkeep
and adds little. Supersedes
[0073](0073-migrate-breaking-raw-schema-changes-after-an-upgrade.md). Amends
[0074](0074-run-every-after-upgrade-step-in-one-job.md), whose job now has one
step, and [0075](0075-rehearse-raw-upgrades.md), whose record of names now
refuses a rename instead of asking for its migration.

## Context

0073 added code that moves a client's raw tables when a release renames a raw
schema: declared renames, a copy and swap for DuckDB and DuckLake, receipts in
the warehouse, guards on every load, build and check, and a status file shared
between the two code locations. One rename used it, the move to `raw_<source>`
in 2.1.0. Release 7.0.0 retired that rename, and no source has declared another.
Since then every load and every dbt build has asked whether any of zero renames
is pending. The code and its tests came to about 2,000 lines.

Raw names now come from one rule
([0070](0070-declare-each-source-once-in-each-package.md)), so a release has
little reason to rename one again.

## Decision

- **The migration code is removed**, with its guards, its receipts' readers, its
  setting `ANALYTICS_MIGRATION_STATUS_FILE` and `legacy_raw_schemas` on a source.
  `raw_upgrade` and its sensor stay, and only add declared columns
  ([0066](0066-add-declared-raw-columns-after-an-upgrade.md)).
- **A release does not rename a raw schema.** `raw_schema_names.json` still
  records each source's name, and a test fails when the code gives another. The
  upgrade rehearsal still compares every loaded row before and after.
- **A rename that is worth it ships its own code** for the warehouses clients
  then use, and removes it once every client has upgraded. The code 0073 had is
  in Git history, in release 9.0.0.

## Consequences

- Loads, dbt builds and checks have one less way to fail, and make fewer
  queries before they start.
- The tables `pipelines.raw_migrations` and `pipelines.raw_migration_files` stay
  in the warehouses that have them. Nothing reads them.
- A lake from before 2.1 still upgrades through 6.0.0 first, as 7.0.0 said.

## Alternatives considered

- **Keep the code for the next rename.** Rejected: it guards every run today
  against something no release declares, and the next rename may need to move
  something else, such as MotherDuck data, which 0073 did not cover.
