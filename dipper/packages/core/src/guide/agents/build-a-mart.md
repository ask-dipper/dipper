---
description: Design or change a dbt transformation, check the result and review it for publication.
for: developers
commands: [dbt.draft, dbt.edit]
---

Start from the business questions and the table people need. A mart is a stable table that a
cube or another model can read. It owns what the rows mean and the transformations they share;
the cube owns what people can count, split, filter, and see.

## Design it

1. Use `mart.list` and `mart.get` to look for the right model and inspect its upstream and
   downstream dependencies. Use `source.tables` for the source's available tables and
   `warehouse.get` for the warehouse's SQL before writing a draft. Reuse existing models and
   tested definitions rather than rebuilding them. For a change to an existing model or an open
   draft, read its SQL and YAML files with `dbt.get` and change them with `dbt.edit` (naming the
   draft's version when one is open) so comments, formatting, and extra YAML fields stay intact.
   Identify consumers before changing its grain, keys, columns, or meaning.
2. Say what one row represents and what key identifies it. Confirm unresolved business
   choices together: the grain, time zone and date, currency and units, inclusion rules,
   and the difference between unknown, zero, and not applicable. Don't ask again about
   decisions already made or infer them from a sample.
3. Keep dependencies one-way: staging cleans a source; intermediate models support marts;
   marts are the stable outputs. Only staging reads raw sources directly. An intermediate
   model must not read a mart. Skip the intermediate layer when it would only pass columns
   through. Check the upstream paths as well as direct dependencies for cycles before you
   draft. For example, put line-level allocations in an intermediate model that feeds the
   line-item mart. If allocations need parent-record totals, compute those in a shared
   upstream model so both published outputs can use them. Don't read the parent-record mart
   to compute the allocations, or read the line-item mart from its own upstream model.
4. Protect the grain at every join. Establish whether the lookup side has one row per key
   and what unmatched keys mean. Where more than one match is possible, aggregate or
   deduplicate first with an explicit business rule, or agree to a different output grain.
   Don't use an unexplained distinct to hide duplicated rows. Choose tests that prove the
   grain: unique and not null for a single-column key, or the equivalent for a composite
   key and non-null checks on its parts. Add relationship or accepted-value checks where
   the intended contract calls for them.
5. Sort table-materialized fact and time-series marts by their primary date or timestamp column
   (followed by any common filter column) in the final query. DuckLake writes Parquet row groups
   in output order and uses their min/max bounds to skip data outside a query's date filter,
   which keeps time-range queries fast, especially over remote object storage. Small dimension
   tables and views don't need sorting.
6. Keep Jinja within Dipper's supported subset: drafted models allow only
   `{% if is_incremental() %}`, `{% else %}`, and `{% endif %}` blocks, along with `ref()`,
   `source()`, `this`, `config()` without SQL hooks, grants, or another database, macros, and
   `{# comments #}`. Blocks such as `{% set %}`, `{% for %}`, other `{% if %}` conditions, Jinja
   filters (`|`), and `dbt_project.yml` `vars:` aren't available. Put configurable lists or lookup
   values in a `dbt.seed` (header-only empty seeds are allowed) and join it with `ref()`.

## Check it and make the result reviewable

1. Read the shape-tables article with `docs.get` and the input with `command.describe`.
   Use the exact dbt references from `mart.get` or `source.tables`; for a raw table, use
   the expression from `source.declare` only in staging. Draft dependencies first: a model draft
   reads the open model, seed, and snapshot drafts below it via `ref()`, so check and publish only
   the top one, which carries them in one commit.
2. Use `dbt.draft` to save a new model (its SQL and descriptions for all output columns), or
   `dbt.edit` to change an existing model or open draft (naming the version from `dbt.get` when
   editing an open draft). Use `draft.check` with the dbt kind for that version. End the
   turn in chat. Hosted chat reports completion; in developer chat on the Mac use
   `draft.check.get` once when asked. Outside chat use `run.wait` once if available.
   Keep the run ID and inspect the outcome with `draft.check.get`. If a check fails,
   explain where and fix the draft before retrying. If a check or warehouse read
   isn't available, say what's missing rather than going around the tools.
3. On the checked draft, reconcile a few meaningful slices against a trusted upstream
   count or total at the same grain, period, currency, and filters. Check for unexpected
   changes in row count, unmatched rows, and doubled amounts. For allocations, compare
   distributed amounts to the amount to split and explain any remainder or unallocated
   amount. Where available, use `warehouse.query` with small, aggregate-only reads and no
   personal data. Treat unexplained duplicate keys, cycles, and failed checks as blockers;
   say explicitly when a comparison could not run rather than calling it verified.
4. Show `draft.preview` for the current version with its grain, keys, check and reconciliation
   findings, and warnings. Then show a short bullet summary grouped by business topic — never
   Markdown tables — anchored to one real row from the same checked draft when `warehouse.query`
   is available, putting observed non-sensitive values inline beside exact column names and
   noting only non-obvious rules. On wide tables, roll straightforward pass-through columns into
   grouped lines instead of listing each on its own. Never sample personal data, identifiers, or
   private free text, never present an invented value as observed, and skip repetitive labels for
   observed or unsampled values (list unsampled columns cleanly without values, or say nothing
   was sampled when no safe row is available). Ask to publish only after the person reviews that
   version.
5. Use `draft.publish` on the approved, checked version and verify the build run returned
   by the command before relying on the table or moving to a dependent model or cube.
   If publication succeeds but the build is blocked, report those facts separately and
   keep the run ID. Don't publish a second time just to restart a build.
