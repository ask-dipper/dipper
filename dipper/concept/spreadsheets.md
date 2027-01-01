# Spreadsheet apps

A team can use a workbook to forecast revenue from actual sales, adjust an assumption with Ask Dipper and review the effect on a protected result.

## Start a workbook

Open a spreadsheet from [Apps](interface.md#apps-page). The workbook fills the space below the app header. One tab is active at a time. Keep the formula bar, sheet tabs and current selection visible while working. Use Dipper’s typeface and let people change size, emphasis, alignment, colors and number formats.

Add a tab in one of three ways.

- **Blank sheet** starts an editable grid for values, formulas, notes or scratch work. Formulas can reference cells and named ranges on other sheets.
- **Warehouse data** opens Ask Dipper. Describe the data, inspect the proposed result and add a read-only tab. There is no manual query builder in this release.
- **Upload CSV** creates an editable snapshot. Preview the rows and column types before import. Keep formula-like text literal. Explain parsing or size problems before adding a sheet. The page previews with the code `app.workbook.edit`'s `importCsv` op runs, so the CLI and chat import a CSV's text the same way. This does not create a warehouse table or a refresh schedule.

Save and reopen the workbook with its sheets, formulas, formatting, named ranges and source definitions intact. The published definition belongs to the client. Keep warehouse results and chat transcripts out of the published file.

## Ask Dipper

A floating conversation stays with the workbook. People can type requests, ask follow-up questions and keep working in the grid. Show the sheet and selection a request refers to. Capture that context when the person sends the message. Switching tabs while Dipper works cannot redirect an edit.

For example, select the first quarter’s growth assumptions and ask “Set these to 5% and explain what happens to revenue.” Dipper applies the edit, recalculates and identifies the changed cells and affected results. A follow-up can refer to that change. If the target is ambiguous, ask which cells the person means. If the workbook changed underneath the request, recheck the target before writing.

The page and agent use the same typed commands, access checks and review rules. A viewer may ask about visible results. An edit requires [app edit rights](edit-lifecycle.md#who-can-edit-and-publish). Enforce those rights again on the server, including on paste, undo and assistant actions.

## Warehouse tabs

Ask “Bring in monthly net revenue by channel for the last six complete months.” Show the proposed metrics, dimensions, dates, filters, row and column layout and a sample before adding the tab. In [Auto](commands.md), a tab the person clearly asked for is added without a question or a sample. Explain any limits or truncation. Clarify ambiguous metrics. Save a reproducible [dataset](datasets.md) with the workbook. Use the person’s existing access to Cube. There is no SQL editor or new raw warehouse permission.

- A single cube or published view must support all selected metrics, breakdowns, filters and dates. A [multi-fact view](metrics.md#multi-fact-views) qualifies when it supports the whole query. Otherwise offer separate tabs and let the person combine them explicitly in formulas.
- Give each dimension its own column and repeat its value on each row. Keep the selected order. In a flat table each metric has a column. For a monthly pivot, put periods across columns and distinguish metrics on separate rows. Keep the date range independent of grouping. Omit date controls for undated data. Calculate comparisons in the workbook.
- Show the source, last successful refresh and a quiet read-only treatment. Allow selection, copying where permitted and formula references. Explain how to change the source or make an editable snapshot. A snapshot has no live link. Nobody can type over warehouse results, even in a draft.
- On refresh, match values by metric, dimension values and period. A changed row order must never redirect a reference. Update compatible values and recalculate formulas together. If a refresh would break references or change what a shared output means, show the impact before applying it. Keep the last successful result marked stale on failure while access still allows it.

Check permissions when opening, refreshing, copying, sharing and reading a dependent result. Never serve another person’s cached values or reveal restricted data through a formula, draft, snapshot or chat. If access is lost, hide affected values and explain what is unavailable. Never substitute zero.

## What needs review

A named range lets formulas on any tab of the same workbook use a block of cells while the author moves scratch calculations or changes formatting elsewhere. Show its name, protection and the formulas that use it on selection. A workbook never reads another workbook: each brings in its own warehouse data. Keep a stable identity across moves. Show a light boundary on protected ranges. App locking controls who can edit the app. Range protection controls which edits need review.

| Change | Result |
| --- | --- |
| Formatting alone, including on a protected output | Save immediately without publishing pending value or formula changes. |
| An independent input, formula or scratch edit | Save immediately. Local recalculation alone does not require review. |
| A protected cell, a protected range definition or an edit that changes a protected range, even indirectly | Apply to the shared draft immediately. Show the affected ranges and the formulas that use them. Keep published results unchanged until review and publish. |
| An attempt to overwrite a warehouse cell | Refuse the edit and offer the source or snapshot actions. |

Check the whole operation, including pasted blocks, structural edits and assistant requests. If any part requires review, keep the operation together in the draft. Review shows the before and after values, formulas and affected ranges. Publish validates access and dependencies again. Prevent removal while a formula would break. Discard restores the published result without losing unrelated saved edits.

## First release check

In a sample workspace, bring in actuals with Ask Dipper, add an editable forecast and reference the actuals across tabs. Protect a named revenue output. Ask Dipper to change a contributing input. An editor sees the recalculated draft while a viewer still sees the previous result. Change formatting, reopen the workbook and verify the draft stayed private. Publish, refresh reordered actuals and verify the viewer sees the correct result. Repeat with a restricted viewer and verify no restricted values appear.

The standalone [Explore data builder](https://github.com/ask-dipper/dipper/issues/349), manual warehouse selection, workbook file conversion and warehouse seed creation are separate work.
