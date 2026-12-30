---
title: Upload a CSV as a lookup table
for: developers
commands: [dbt.seed.draft, dbt.seed.edit, dbt.seed.remove, draft.check, draft.check.get, draft.preview, draft.publish, run.wait]
---

# Upload a CSV as a lookup table

Some useful data is small and lives nowhere but a file: monthly sales targets
by region, a list mapping SKUs to product lines, your public holiday calendar, or
the right spelling for names your tools write differently.
Upload it as a CSV, and it becomes a table your reports can use, so you can
chart actual sales against target.

Dipper calls this kind of table a **seed**. It suits data that changes rarely.
If someone updates the numbers every week in a spreadsheet, [connect Google Sheets](google-sheets.md)
instead, and the changes will flow in on their own.

**Who can do this:** Developers publish seeds. Include only data you’re allowed to share with your
workspace and with the AI model your chat uses.

## Upload the file

1. Prepare the file. Put column names in the first row and keep them simple,
   such as `region_code`, `month` and `target`. Each cell should hold one value.
2. Attach the CSV in chat, or paste a short table. Ask Dipper to make a seed,
   and say which columns together identify a row. For targets, that’s region
   and month.
3. Dipper suggests a type and description for each column and flags any that
   look like personal data. It works these out from the header and the first
   few rows, so check them.
4. Review the test results and the preview, then publish — or reference the
   open seed draft directly from a [reporting table](shape-tables.md) draft,
   which checks and publishes the seed with it in one commit.

To correct or add a row later, you don’t need to upload the file again. Ask
for the change, check the draft and publish:

> In region_targets, change the Northeast target for July 2026 to 85,000.

## Replacing a seed, and what the AI model sees

Dipper saves the CSV and its description under `transform/seeds/` in your
workspace’s files.

How much the AI model sees depends on how you supply the data. From an attached
file, only the header and first few rows go to the model. Pasted text goes to
the model in full.

Publishing a new version replaces the whole table. The preview counts the rows
added, removed and changed. Read those counts: a file with a row missing
removes that row. Removing a seed also deletes its table from the warehouse.

## Troubleshooting

- **The file was refused.** It needs to be a UTF-8 CSV of 2 MB or less, with
  a header row (zero data rows are allowed when column types are declared). Tables pasted in chat are limited to
  20,000 characters. The CLI takes the full 2 MB as `csv`. Check that every row has the same number of values as the
  header.
- **“More than one row matches.”** The columns you named don’t identify a row
  uniquely. Add another, such as the year alongside region and month.
