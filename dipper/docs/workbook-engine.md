# Workbook engine decision

For [#351](https://github.com/ask-dipper/dipper/issues/351), use Univer 1.6.3 for the first spreadsheet editor and for recalculation in Node. Keep Dipper in charge of the client file, typed edits, access checks and publication. Use the same engine version on both sides. This decision covers the operating plan below. It does not establish Excel compatibility. An offline proof settled it before the app had spreadsheets, and has since been removed: the app's own [calculation](../packages/core/src/apps/workbook/calculate-worker.ts) and its tests replace it.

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

## Formula boundaries

- [`calculate.test.ts`](../packages/core/src/apps/workbook/calculate.test.ts) checks `ROUND`, `SUM`, `SUMIFS`, `XLOOKUP`, `INDEX` with `MATCH`, `IFERROR` and `LET` on specific inputs, and each failure below. Run it on every engine upgrade.
- Sheets-style `QUERY` and a missing worksheet returned `#NAME?`. Division by zero returned `#DIV/0!` and an incomplete expression returned `#VALUE!`. Preserve the authored formula for repair. Block publication of a failed calculation.
- A self-reference returned zero **before** the circular reference diagnostic arrived. The [worker](../packages/core/src/apps/workbook/calculate-worker.ts) waits for both applied results and the calculation end notification, then rejects cycles. A stopped or timed-out calculation also fails. A JavaScript timer cannot interrupt synchronous work, so the calculation runs in a worker with an external deadline and a memory budget.
- An empty cell can legitimately behave like zero. Verify source availability and shape before evaluating formulas. Treat a missing binding or revoked access as unavailable, even if a formula could mask it.

## Practical size

The removed proof measured these sizes. Each row depended on the same assumption and a cross-sheet value, and one named range covered those rows. These are medians of three fresh Node 24.22.1 processes per size on an Apple M5 with 24 GiB of memory. Open includes engine setup, initial calculation and sheet protection. Edit includes recalculating every dependent row. Peak RSS covers the whole process. The times exclude module loading, YAML parsing, browser rendering and warehouse queries.

| Formula rows | Open | Edit | Peak RSS |
| ---: | ---: | ---: | ---: |
| 100 | 56 ms | 15 ms | 184 MiB |
| 1,000 | 89 ms | 28 ms | 219 MiB |
| 5,000 | 224 ms | 163 ms | 346 MiB |
| 10,000 | 468 ms | 386 ms | 472 MiB |
| 25,000 | 1,053 ms | 960 ms | 748 MiB |
| 50,000 | 2,039 ms | 1,988 ms | 963 MiB |

Start interactive testing at 1,000 dependent cells and include 5,000 as a stress case. At 10,000 the cost of a full recalculation is already visible. Aggregate large datasets in Cube, batch edits and measure browser responsiveness and concurrent workers before setting a product limit. The proof stopped at 50,000 rows. A deep dependency chain or a large lookup can have a different cost.

## Licensing and fallback

The [versioned upstream license](https://github.com/dream-num/univer/blob/v1.6.3/LICENSE) and package manifests identify the open-source packages as Apache-2.0. The [upstream licensing guide](https://github.com/dream-num/univer/blob/v1.6.3/README.md#scope-and-licensing) distinguishes headless use of that core from separately licensed SDKs. Before shipping, include the license and applicable notices, retain attribution and mark upstream changes as required by [Apache 2.0 section 4](https://www.apache.org/licenses/LICENSE-2.0#redistribution). Review the exact shipped dependency set again.

| Capability | Evidence and decision |
| --- | --- |
| Grid, tabs, editing and formatting | The Storybook prototype used the Apache-2.0 `@univerjs/preset-sheets-core` 1.6.3. See the [Sheets feature matrix](https://docs.univer.ai/overview/features/sheets). The Node proof checked model styles without rendering the UI. |
| Calculation and named outputs | `@univerjs/core`, `engine-formula`, `sheets` and `sheets-formula` 1.6.3 ran the proof. The Apache-licensed [workbook API](https://github.com/dream-num/univer/blob/v1.6.3/packages/sheets/src/facade/f-workbook.ts#L886) provides defined names. No commercial name manager is required. |
| Protection | The [worksheet permission API](https://github.com/dream-num/univer/blob/v1.6.3/packages/sheets/src/facade/permission/f-worksheet-permission.ts#L281) supplies read-only behavior. The matrix also lists range protection as open source. Dipper must decide when a protected edit needs review. |
| Outside the evaluation | Exclude commercial pivot tables, Office conversion, hosted collaboration, revision history and AI SDK extensions. A pivoted query result can be displayed as ordinary cells. |

If an upgrade breaks a required result, keep the last verified version and block the incompatible formula. If licensing, resource use or parity prevents shipping Univer, run the operating plan and `calculate.test.ts` against IronCalc behind the same worker. Keep the YAML and operation contract. Switch only after the alternative matches the reference results and passes its own UI and license review. Never silently mix calculation engines within one workbook.
