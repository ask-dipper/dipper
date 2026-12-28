---
name: build-a-mart
description: Design or change a dbt transformation, check the result, and review it for publication. Use when drafting or editing dbt models, staging, or marts.
---

Start from the business questions and the table people need. A mart is a stable table
that a cube or another model can read: it owns what rows mean and shared transformations;
the cube owns what people count, split, filter, and see.

## Design it

1. Use `mart.list` and `mart.get` to find existing models and inspect upstream/downstream
   dependencies. Use `source.tables` for available source tables and `warehouse.get` for
   SQL dialect before drafting. Reuse existing models rather than rebuilding them. For
   changes to an existing model or open draft, read SQL and YAML with `dbt.get` and edit
   with `dbt.edit` (passing the open draft's version) so comments and formatting stay
   intact. Identify consumers before changing grain, keys, columns, or meaning.
2. State what one row represents and what key identifies it. Confirm unresolved business
   choices together: grain, time zone and date, currency and units, inclusion rules, and
   unknown vs. zero vs. not applicable. Don't re-ask decided questions or infer them from
   a sample.
3. Keep dependencies one-way: staging cleans a source; intermediate models support marts;
   marts are stable outputs. Only staging reads raw sources directly; intermediates never
   read marts. Skip intermediate layers that only pass columns through. Check full
   upstream paths for cycles before drafting (put shared parent totals upstream of both
   outputs rather than creating a cycle).
4. Protect the grain at every join. Verify whether the lookup side has one row per key
   and what unmatched keys mean. Aggregate or deduplicate with an explicit rule when
   multiple matches exist—never use an unexplained `DISTINCT`. Add tests that prove the
   grain (`unique` and `not_null` on single or composite keys) plus relationship or
   accepted-value checks where needed.
5. Sort table-materialized fact and time-series marts by their primary date/timestamp
   column (then any common filter column) in the final query so DuckLake Parquet row
   groups skip out-of-range dates cleanly. Small dimensions and views don't need sorting.
6. Stay within Dipper's supported Jinja subset: `{% if is_incremental() %}`, `{% else %}`,
   `{% endif %}`, `ref()`, `source()`, `this`, `config()` without SQL hooks, macros, and
   `{# comments #}`. No `{% set %}`, `{% for %}`, other `{% if %}`, filters (`|`), or
   `vars:`. Put configurable lists or lookups in a `dbt.seed` (empty header-only seeds
   are allowed) and join via `ref()`.

## Check and review

1. Read `shape-tables` with `docs.get` and inspect command inputs with `command.describe`.
   Use exact dbt references from `mart.get` or `source.tables`; use `source.declare` only
   in staging. Draft dependencies first—a model draft reads open model, seed, and snapshot
   drafts below it via `ref()`, so check and publish only the top one to commit together.
2. Save new models with `dbt.draft` (SQL + descriptions for all output columns) or edit
   with `dbt.edit`. Run `draft.check` (`kind: "dbt"`). End the turn in chat so Dipper
   reports completion (outside chat use `run.wait` once if available). Inspect results
   with `draft.check.get`, fixing any failure before retrying.
3. Reconcile a few meaningful slices of the checked draft against a trusted upstream
   count or total at the same grain, period, currency, and filters (checking row counts,
   unmatched rows, doubled amounts, and allocation remainders) using bounded aggregate-only
   `warehouse.query` reads with no personal data. Treat duplicate keys, cycles, and failed
   checks as blockers; state explicitly when a check couldn't run.
4. Show `draft.preview` for the current version with grain, keys, check/reconciliation
   findings, and warnings. Summarize columns in short prose bullets grouped by business
   topic (never Markdown tables), anchored to one real non-sensitive row from the checked
   draft when `warehouse.query` is available. Roll pass-through columns into grouped
   lines on wide tables; never sample personal data, identifiers, or private free text,
   and never invent observed values. Ask to publish only after review.
5. Publish the approved, checked version with `draft.publish` and wait for its build run
   to succeed before building downstream models or cubes. If commit succeeds but build is
   blocked, report both separately with the run ID—never publish twice to restart a build.
