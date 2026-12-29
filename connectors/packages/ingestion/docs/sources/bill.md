# BILL accounts payable

A daily refresh reads bills by last update. Each selected bill needs its
own document listing, so history runs cover one reporting day each. Set up
[credentials](../credentials/bill.md), then enable `bill` with an explicit
vendor selection. For example, the source block for two fictional vendors:

```yaml
sources:
  bill:
    vendor_scope: "009Example,009Sample"
    history_start: "2026-01-01"
```

In Dipper, a Developer checks `source.list`, uses the key form, then gives
`source.add` the vendor settings and `historyStart` (first day of updates).
Use `source.set` before loading to change the selection. Load history first.
Run `bill_load` and review the results before enabling its schedule.
Select up to 50 comma-separated vendor IDs, or explicitly choose `ALL` for
the organization. The connector applies [server-side filters](https://developer.bill.com/docs/filterable-fields)
and checks returned IDs. It never falls back to a wider read. Vendors
are a separate snapshot. Bills use [BILL list searches](https://developer.bill.com/docs/search-op-with-lists)
with UTC `updatedTime` at or after the start and strictly before the end.
Only the first request includes filters. Continuations send the cursor and
page size, and every bill must still match both vendor and time bounds.
`bill_updated_at` records that instant on bills, documents and worksheet rows.

## What lands

The `raw_bill` tables have matching `stg_bill__` models. Join vendors to
[bills](https://developer.bill.com/docs/ap-bills) by `vendor_id`, bills to
[attachments](https://developer.bill.com/reference/listdocuments) by
`bill_id`, and attachments to worksheet rows by `document_id`.
These are provider IDs. For AP, the invoice identity is the bill ID, not
the user-entered invoice number. Amounts are as BILL reports them, not
converted or safe to add across currencies. There is no payment, line
item, recipient, bank, contact, comment or name import.

By default only document IDs, joins, an XLSX flag and an imported row count
land. Count attachments where `is_xlsx` is false for skipped file types;
`imported_rows = 0` means no worksheet read on that attachment's last pass.
No filenames, download links or workbooks are stored.

## Optional worksheets

Set `xlsx_worksheet` to a non-sensitive exact visible worksheet title to
import **all nonblank rows**, including headers and hidden rows, from that
sheet in every clean .xlsx document in scope.

Alternatively, use `xlsx_by_vendor` for vendors listed in `vendor_scope`
(not `ALL`). In Dipper, give `source.add` these settings or set them
before the first load with `source.set`:

```yaml
vendor_scope: "009Example,009Sample"
xlsx_by_vendor:
  009Example: only
  009Sample: [Overview, Items]
```

- `only` requires exactly one sheet, whatever its title. A workbook with
  more sheets fails rather than making a guess.
- A list of 1 to 8 distinct exact titles reads only those sheets. If none
  match, the document stays metadata only. A partial match fails the load.
  Review XLSX attachments with zero imported rows for changed layouts.
- To read only certain workbooks, use a filename filter for that vendor:

  ```yaml
  xlsx_by_vendor:
    009Example: {prefixes: ["Detail-", "Daily "], sheets: active}
    009Sample: {prefixes: ["Report-"], sheets: [Overview, Items]}
  ```

  Give 1 to 8 distinct, non-sensitive prefixes of up to 80 characters.
  Matching is case-sensitive on the trimmed filename, not its directory.
  Unmatched attachments stay metadata only, without a download. Do not put
  customer or account details in prefixes. For matched files, `sheets`
  takes the same title list or `only`. It also accepts `active` to read
  just the workbook's saved active tab. Use this only when the vendor
  reliably opens the intended tab. A hidden or unavailable active sheet
  fails the read. A list containing the title `active` still means that
  literal title.
- Vendors without a choice stay metadata only. Never combine this setting
  with `xlsx_worksheet`. Titles are configuration, not secrets.

Join rows by `document_id`, `worksheet_index` and `row_number`. The index
starts at one in **configured order**, not tab order. It is one for
`only`, a single title, and pre-upgrade rows in staging.

Both settings import all nonblank rows, including hidden rows. The
positional JSON array `cells_json` is marked PII. It can
contain any personal or financial information in the sheet. Restrict
warehouse, staging and pipeline state access before opting in. Treat cells
as untrusted data even on export. No interpretation of layouts, macros,
formulas or business rules. Dates and times become strings; formatting and
trailing blanks are not preserved. Row numbers start at one and retain gaps.

## Limits and recovery

Each load validates the selection before handing any rows to dlt. Pending
uploads (temporary 0du IDs), duplicate IDs, invalid pages, failed downloads,
unclean scans of requested files, empty or missing sheets, formula or error
cells, damaged files and limit violations fail the read. Row and cell
positions must increase in order; a missing coordinate means the next
position. A cell that names another row fails the read. No read coverage
is published for a failure. Retry after correcting the input or letting
BILL complete the upload. A failed item blocks the whole selection; use a
separate narrower selection for independent recovery, not partial success.

A document-only change might not update the bill. Find the bill's current
last update in BILL, convert to the reporting day and ask Dipper for
`load.history.preview` with `load: bill_load`, that day as both `from`
and `to`, and `reload: true`. Extend history first if necessary. Confirm
the preview and use `load.history.start` with those same arguments. Follow
`load.history`, then run a regular load. Use the latest bill update day
if it changed again. History reads current documents, not prior versions.

Rereads merge entities by final IDs and replace the complete row group of
each successfully read document, even if shorter. Missing records are never
pruned: an unannounced omission by the API cannot be distinguished from a
deletion. A removed file, a new document ID or a file no longer classified
as XLSX can leave old rows. Do not assume absence or disabling import erases
prior data. To change scope, sheet or account, remove the source and its
stored data after reviewing dependencies and re-add it. This is not an
atomic multi-table warehouse transaction; pending writes use normal dlt recovery.

- 100 records per page, 20,000 IDs per entity, 2,000 calls, 128 MiB of
  responses, 8 MiB per API response and 32 MiB per download. A full
  final page without an explicit
  null nextPage is refused, as is an empty continuation: BILL does not
  guarantee how an exact multiple ends. Narrow the selection where possible;
  a single ambiguous vendor/day may remain blocked. GET retries twice on rate limits and selected
  server errors. Connect/read timeouts are 5/20 seconds; a ten-minute
  budget is checked between calls and chunks, not a hard wall-clock limit.
- Up to 50 workbooks. Each isolated reader allows 512 ZIP entries, 160 MiB
  expanded, 200:1 per entry, 512 MiB address space, 120 CPU seconds and
  150 seconds elapsed. Per sheet: 100,000 row positions, 256 columns.
  Per workbook: 100,000 nonblank rows, 64 KiB JSON per row and 32 MiB
  JSON total. Per window: 250,000 rows and 64 MiB JSON.
  Use daily history chunks for larger ranges. Regular
  refreshes can include overlap days. Even one day may exceed the caps;
  that requires smaller scope or files, not a larger unbounded scan.
