# Workbook engine decision

For [#351](https://github.com/ask-dipper/dipper/issues/351), use Univer 1.6.3 for the first spreadsheet editor and for recalculation in Node. Keep Dipper in charge of the client file, typed edits, access checks and publication. Use the same engine version on both sides. This decision covers the operating plan below. It does not establish Excel compatibility.

## Reproduce the evaluation

After the [normal install](../DEVELOPMENT.md#run-it), run from the repo root with Node 24.

```sh
pnpm test scripts/workbook
pnpm workbook:verify
pnpm workbook:verify --rows 1000
```

The [verification script](../scripts/workbook/verify.ts) runs offline with four development-only Univer packages. It needs no browser, client repo, warehouse, credentials or commercial SDK. It uses the [synthetic operating plan](../fixtures/workbooks/operating-plan.yaml). Only use this evaluation with trusted fixtures.

| Check | Expected result |
| --- | --- |
| Load $100,000 of December sales into read-only `Actuals!B2` | The first month references that cell. Growth of 5%, 4% and 6% yields $329,952 for Q1. |
| Change `Forecast!B2` to 10% at revision 1 | January through March become $110,000, $114,400 and $121,264. The sum of `forecast_revenue` is $345,664. Revision 2 rejects a second write against revision 1. |
| Open only the saved definition in a fresh Node process | The same source produces $345,664. The named range, cross-sheet formula, bold total, currency and percent formats and worksheet protection survive. |
| Supply $200,000 instead, without editing the file | The reopened result is $691,328. Missing source data stops the calculation. |

## Verify the operating plan in the app

Run `pnpm test:stack scripts/workbook/operating-plan.stack.test.ts` with Docker and Playwright Chromium installed.
The [browser test](../scripts/workbook/operating-plan.stack.test.ts) opens a disposable copy of Acme in two browser sessions.
A scripted model calls the real commands and passes the warehouse preview ID into the approval request.
This checks the app, permissions, Cube and calculation engine. It leaves model interpretation and live client data untested.

1. As Priya, create a spreadsheet in Apps. Ask Dipper for September 2026 order value by sales channel in a monthly pivot, web first. Approve the preview as **Actuals**. The web value in `C2` is $57,447.20.
2. Import a CSV named `Assumptions.csv` with a header `Channel,Growth` and one row `web,4%`. Share with Marketing.
3. Enter `=ROUND(Actuals!C2*(1+Assumptions!B2),2)` in `Sheet1!B2`. Name it `web_revenue`, protect the range and publish. Sam sees 59745.09. Lock Sheet1 from its right-click menu and unlock it from the active tab’s chevron. Drag row 2 below row 3. Verify that the draft moves `web_revenue` to B3 and Sam’s copy stays at B2. Undo the move.
4. Select `Assumptions!B2`, ask Dipper to change it to 5%, switch tabs and approve. Apply currency formatting to the forecast and reopen. Priya sees $60,319.56 in Review. Sam sees $59,745.09. Discard restores $59,745.09 for Priya and keeps the formatting.
5. Repeat the edit and publish. The test reverses the sort on the disposable source and checks that Cube now returns point of sale ($4,002) first. Refresh Actuals. The web forecast remains $60,319.56 for both people without another publish.
6. Remove Marketing from the audience. Verify Sam can no longer copy the forecast from the open page or reopen the workbook.

## Client file and edit boundary

The YAML file holds an ordered pair of sheets with stable IDs, an authored cell map, a source definition with a target cell and a named output with its own ID. The [schema](../scripts/workbook/plan.ts) separates the file format version from the edit revision. This small proof supports one source scalar and one named range. The cell map allows A through Z and rows 1 through 99,999. Those are fixture constraints.

Univer’s native `book.save()` contains the warehouse value **and** the computed total. The probe checks both in memory. Never commit that snapshot. Serialize the validated Dipper definition instead. It has no fields for warehouse rows, cached formula results, chat messages or engine permission resources. A person can still type sensitive content into a cell. Apply app access rules to the definition itself.

On open, authorize the viewer, resolve the source again, build both sheets, register the name, calculate and restore protection before handing out the workbook. The proof substitutes a local function for authorization and Cube. The source has two guards. The typed operation refuses the target, and a direct range write through Univer leaves the value unchanged. Editor protection alone cannot authorize a command.

The sample operation is `{ kind: "setNumber", expectedRevision: 1, sheetId: "forecast", cell: "B2", value: 0.1 }`. It accepts a finite number for an existing assumption and leaves the prior definition intact. For [#352](https://github.com/ask-dipper/dipper/issues/352), check rights and compare the current revision inside the same write transaction. Recheck before committing a calculated candidate. Reject stale edits and reload. This proof exercises the revision rule in memory. Concurrent storage, drafts and live permissions still need implementation.

## Formula boundaries

- The probe checks `ROUND`, `SUM`, `SUMIFS`, `XLOOKUP`, `INDEX` with `MATCH`, `IFERROR` and `LET` on specific inputs. Retest those examples on every engine upgrade.
- Sheets-style `QUERY` and a missing worksheet returned `#NAME?`. Division by zero returned `#DIV/0!` and an incomplete expression returned `#VALUE!`. Preserve the authored formula for repair. Block publication of a failed calculation.
- A self-reference returned zero **before** the circular reference diagnostic arrived. The [adapter](../scripts/workbook/engine.ts) waits for both applied results and the calculation end notification, then rejects errors and cycles. A stopped or timed-out calculation also fails. A JavaScript timer cannot interrupt synchronous work. Isolate production calculation in a worker with an external deadline and a memory budget.
- An empty cell can legitimately behave like zero. Verify source availability and shape before evaluating formulas. Treat a missing binding or revoked access as unavailable, even if a formula could mask it.

## Practical size

Each row depends on the same assumption and a cross-sheet value. One named range covers those rows. The probe checks its sum before and after the edit. These are medians of three fresh Node 24.22.1 processes per size on an Apple M5 with 24 GiB of memory. Open includes engine setup, initial calculation and sheet protection. Edit includes recalculating every dependent row. Peak RSS covers the whole process. The times exclude module loading, YAML parsing, browser rendering and warehouse queries.

| Formula rows | Open | Edit | Peak RSS |
| ---: | ---: | ---: | ---: |
| 100 | 56 ms | 15 ms | 184 MiB |
| 1,000 | 89 ms | 28 ms | 219 MiB |
| 5,000 | 224 ms | 163 ms | 346 MiB |
| 10,000 | 468 ms | 386 ms | 472 MiB |
| 25,000 | 1,053 ms | 960 ms | 748 MiB |
| 50,000 | 2,039 ms | 1,988 ms | 963 MiB |

Start interactive testing at 1,000 dependent cells and include 5,000 as a stress case. At 10,000 the cost of a full recalculation is already visible. Aggregate large datasets in Cube, batch edits and measure browser responsiveness and concurrent workers before setting a product limit. The probe stops at 50,000 rows. A deep dependency chain or a large lookup can have a different cost.

## Licensing and fallback

The [versioned upstream license](https://github.com/dream-num/univer/blob/v1.6.3/LICENSE) and package manifests identify the open-source packages as Apache-2.0. The [upstream licensing guide](https://github.com/dream-num/univer/blob/v1.6.3/README.md#scope-and-licensing) distinguishes headless use of that core from separately licensed SDKs. Before shipping, include the license and applicable notices, retain attribution and mark upstream changes as required by [Apache 2.0 section 4](https://www.apache.org/licenses/LICENSE-2.0#redistribution). Review the exact shipped dependency set again.

| Capability | Evidence and decision |
| --- | --- |
| Grid, tabs, editing and formatting | The Storybook prototype used the Apache-2.0 `@univerjs/preset-sheets-core` 1.6.3. See the [Sheets feature matrix](https://docs.univer.ai/overview/features/sheets). The Node proof checks model styles without rendering the UI. |
| Calculation and named outputs | `@univerjs/core`, `engine-formula`, `sheets` and `sheets-formula` 1.6.3 run the proof. The Apache-licensed [workbook API](https://github.com/dream-num/univer/blob/v1.6.3/packages/sheets/src/facade/f-workbook.ts#L886) provides defined names. No commercial name manager is required. |
| Protection | The [worksheet permission API](https://github.com/dream-num/univer/blob/v1.6.3/packages/sheets/src/facade/permission/f-worksheet-permission.ts#L281) supplies read-only behavior. The matrix also lists range protection as open source. Dipper must decide when a protected edit needs review. |
| Outside the evaluation | Exclude commercial pivot tables, Office conversion, hosted collaboration, revision history and AI SDK extensions. A pivoted query result can be displayed as ordinary cells. |

If an upgrade breaks a required result, keep the last verified version and block the incompatible formula. If licensing, resource use or parity prevents shipping Univer, run this same fixture, edit and failure suite against IronCalc behind the adapter. Keep the YAML and operation contract. Switch only after the alternative matches the reference results and passes its own UI and license review. Never silently mix calculation engines within one workbook.
