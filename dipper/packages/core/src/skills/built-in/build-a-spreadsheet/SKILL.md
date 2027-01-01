---
name: build-a-spreadsheet
description: Build or restructure a spreadsheet, link live data, and verify formulas. Use when creating or editing a workbook with editable assumptions or formulas.
---

## Choose the workbook

Start with the question, the outputs, and what the person wants to change themselves.
A forecast needs editable assumptions; a report for browsing trends may be better as
a dashboard (load `build-a-dashboard` with `skill.get`). Check `app.list` before
creating a duplicate. Inspect each command with `command.describe` before first use.

- New: `app.create` with `kind: spreadsheet` saves a private spreadsheet immediately. Reuse its first
  blank tab. Use the returned sheet ID, not the tab name, for edits.
- Existing: read `app.get` and, if there's a draft, `draft.get`. Work from the
  shared draft when present. Read the relevant ranges with `app.workbook.read`.
  Preserve unrelated cells, formatting, and existing formulas.

## Choose how values should update

- Keep live actuals, editable assumptions, and calculated results distinct. Label units,
  currencies, and periods. Use one assumption cell per input; reference it from formulas.
  Don't paste query results into cells. Use snapshot only for a requested static copy.
- For live data confirm ambiguous definitions, then inspect `metric.list` for the
  cube and dimensions. Use `app.workbook.preview` with the current revision and one
  cube or published view. Choose flat columns for detail or a monthly pivot for periods
  across columns. Give dates separately from grouping. Use separate tabs if metrics
  are incompatible. Show the sample, dates, filters, and any limit before `addWarehouse`
  with the exact source and preview ID.
- A workbook can't read another workbook. To reuse its numbers, add the same warehouse data
  here, or build the calculation as a tab in that workbook. Warehouse tabs are read-only.
- Use `defineRange` to name cells for formulas, and to protect a result people rely on.
- For a refresh, call `app.workbook.refresh` without `confirm` first. If it requests review,
  explain missing values and affected references. Confirm only after the person accepts.
  Mention stale data when explaining results.

## Build and check

1. Group related operations in `app.workbook.edit` with the current revision and sheet IDs.
   Give `purpose` as a short verb phrase such as “Build a monthly revenue model”, without
   cell lists, permission requests, or safety claims. Count rows, columns, and tabs from 1;
   moves use the final position. Confirm exact deletions and respect locks.
2. Write formulas, not their calculated values. For example, with units in B2 and price in
   B3 use `=B2*B3` for revenue. Store percentages as decimals (0.05) with percent formatting.
   Distinguish a missing input from zero and don't hide errors with a blanket zero fallback.
   A row grows to fit wrapped text only while it has no height set, so don't set one on rows
   with wrapped text. Leave titles unwrapped.
3. Read the resulting values and inspect the impact on dependent tabs. Check one period
   independently, compare totals with the source, and look for shifted references,
   missing periods, and division by zero. Report any discrepancy instead of declaring
   success. For a conflict, reread and resolve it; never silently retarget a selection.
4. Say what saved immediately and what needs review. For a draft explain affected
   ranges and consumers; viewers still see the published results. Use `draft.publish` or
   `draft.discard` only when requested, with the reviewed version. To undo an immediate
   edit, use its returned undo operations with the new revision.
