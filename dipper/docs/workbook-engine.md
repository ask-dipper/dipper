# Workbook engine decision

Spreadsheet apps use Univer 1.6.3 for the editor and for recalculation in Node. Dipper stays in charge of the client file, typed edits, access checks and publication. Use the same engine version on both sides. This does not establish Excel compatibility.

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
- An array formula, such as `SEQUENCE` or `FILTER`, also fills the cells beside it. The engine's dependency tree lists only what a formula reads, so the worker reports the filled rectangle with it. [`dependencies.ts`](../packages/core/src/apps/workbook/dependencies.ts) follows a change through every cell of that rectangle, and through content that blocks it.
- An empty cell can legitimately behave like zero. Verify source availability and shape before evaluating formulas. Treat a missing binding or revoked access as unavailable, even if a formula could mask it.

## Practical size

A full recalculation of 10,000 dependent rows took about 0.4 seconds and 50,000 took 2, on an Apple M5 without the browser. Aggregate large datasets in Cube and batch edits. A deep dependency chain or a large lookup can have a different cost.

## Licensing and fallback

The [versioned upstream license](https://github.com/dream-num/univer/blob/v1.6.3/LICENSE) and package manifests identify the open-source packages as Apache-2.0. The [upstream licensing guide](https://github.com/dream-num/univer/blob/v1.6.3/README.md#scope-and-licensing) distinguishes headless use of that core from separately licensed SDKs. Review the exact dependency set again when the engine is upgraded. Dipper uses no commercial part: no pivot tables, Office conversion, hosted collaboration, revision history or AI SDK extensions. A pivoted query result is shown as ordinary cells.

If an upgrade breaks a required result, keep the last verified version and block the incompatible formula. If licensing, resource use or parity prevents shipping Univer, run the operating plan and `calculate.test.ts` against IronCalc behind the same worker. Keep the YAML and operation contract. Switch only after the alternative matches the reference results and passes its own UI and license review. Never silently mix calculation engines within one workbook.
