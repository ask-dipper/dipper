# BILL accounts payable

A daily full scan suits modest accounts: the API needs a separate document
listing for each bill. There is no date window or history job. Set up
[credentials](../credentials/bill.md), then enable `bill` with an explicit
vendor selection. For example, the source block for two fictional vendors:

```yaml
sources:
  bill:
    vendor_scope: "009Example,009Sample"
```

In Dipper, a Developer checks `source.list`, uses the key form, then gives
`source.add` those settings. Use `source.set` before loading to change them.
Run `bill_load` and review the results before enabling its schedule.
Select up to 50 comma-separated vendor IDs, or explicitly choose `ALL` for
the organization. The connector applies [server-side filters](https://developer.bill.com/docs/filterable-fields)
and checks returned IDs. It never falls back to a wider read.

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
sheet in every clean .xlsx document in scope. Titles are configuration,
not secrets. The positional JSON array `cells_json` is marked PII. It can
contain any personal or financial information in the sheet. Restrict
warehouse, staging and pipeline state access before opting in. Treat cells
as untrusted data even on export. No interpretation of layouts, macros,
formulas or business rules. Dates and times become strings; formatting and
trailing blanks are not preserved. Row numbers start at one and retain gaps.

## Limits and recovery

Each load validates the selection before handing any rows to dlt. Pending
uploads (temporary 0du IDs), duplicate IDs, invalid pages, failed downloads,
unclean scans of requested files, empty or missing sheets, formula or error
cells, damaged files and limit violations fail the read. No read coverage
is published for a failure. Retry after correcting the input or letting
BILL complete the upload. A failed item blocks the whole selection; use a
separate narrower selection for independent recovery, not partial success.

Rereads merge entities by final IDs and replace the complete row group of
each successfully read document, even if shorter. Missing records are never
pruned: an unannounced omission by the API cannot be distinguished from a
deletion. A removed file, a new document ID or a file no longer classified
as XLSX can leave old rows. Do not assume absence or disabling import erases
prior data. To change scope, sheet or account, remove the source and its
stored data after reviewing dependencies and re-add it. This is not an
atomic multi-table warehouse transaction; pending writes use normal dlt recovery.

- 100 records per page, 20,000 IDs per entity, 2,000 calls, 128 MiB of
  responses, 8 MiB per response. A full final page without an explicit
  end cursor is refused. GET retries twice on rate limits and selected
  server errors. Connect/read timeouts are 5/20 seconds; a ten-minute
  budget is checked between calls and chunks, not a hard wall-clock limit.
- Up to 50 workbooks. Each isolated reader allows 512 ZIP entries, 32 MiB
  expanded, 200:1 per entry, 384 MiB address space, 10 CPU seconds and
  15 seconds elapsed. Per worksheet: 20,000 row positions, 256 columns,
  64 KiB JSON per row, 4 MiB JSON total. Per scan: 50,000 worksheet rows
  and 16 MiB JSON. Larger inputs need a smaller scope or smaller files.
