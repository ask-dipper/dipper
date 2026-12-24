---
title: Work with a spreadsheet
for: everyone
commands: [app.workbook.create, app.workbook.read, app.workbook.preview, app.workbook.edit, app.workbook.refresh, app.draft.get, app.publish, app.discard]
---

# Work with a spreadsheet

Some work fits a spreadsheet better than a dashboard: a revenue forecast,
a budget, a what-if on next quarter’s growth. A Dipper spreadsheet gives you
the usual grid and formulas, with one difference. Your actual numbers arrive on
a **warehouse tab** that Dipper fills in, so you don’t paste in an export every
month.

A typical workbook has one warehouse tab holding actual sales and one blank
sheet where your formulas turn those into a plan.

**Who can do this:** Viewers can read a spreadsheet shared with them and ask about it. Changing it
takes an editor or developer who can edit that app.

## Build a workbook

1. In **Apps**, choose **New app → Spreadsheet**. Give it a name, such as
   *Revenue plan*, and choose **Create spreadsheet**.
2. Bring in your numbers. Choose **+** beside the sheet tabs, then **Warehouse
   data**, and describe what you need:

   > Bring in monthly net revenue by channel for the last six complete months.

3. Dipper shows what it plans to add before it adds anything: the metric, the
   dates, the filters, the columns and a few sample rows. Check them, then add
   the tab. The tab is read-only. You can select, copy and reference its cells,
   but you can’t type over them.
4. On a blank sheet, write formulas that reference the warehouse cells. This is
   where your assumptions go, such as a growth rate for each channel.
5. Change things by asking, if you like. Select the cells that hold your
   assumptions and ask:

   > Set these to 5% and show me which totals change.

   Check that the selection shown with your message is the one you meant
   before you send it.
6. If **Review draft** appears, your edit touched a **protected result** — a
   named output range that dashboards or colleagues depend on. Check the before
   and after values, then choose **Publish**.

To bring in a local file instead, open the same **+** menu beside the sheet
tabs, choose **Upload CSV**, pick your file and choose **Import sheet**. That
gives you an editable copy as of today, with no live link back to the original.
You can also paste a small table in chat and ask Dipper to add it as a sheet.

## Which edits need review

![Read-only warehouse tabs feed formulas on your editable plan sheet. Ordinary edits save right away, while edits affecting a protected result open a Review draft before publishing.](diagram:workbook-flow)

Ordinary edits — formatting, scratch calculations and formulas nothing else
depends on — save straight away. Any edit that changes a protected result goes
into a shared draft instead, even if the cell you changed lives on another tab.
Everyone else keeps seeing the published numbers until you publish.

Discarding that draft restores the published result without undoing the ordinary
edits that already saved.

## Troubleshooting

- **You can’t type in a cell.** It’s on a warehouse tab. To get different
  numbers, ask Dipper for a new warehouse tab. To try a scenario, reference the
  cell from a formula on your own sheet.
- **Your uploaded numbers are out of date.** A CSV upload doesn’t refresh when
  the original file changes. Upload the new file.
- **A refresh asks for review.** The new data would change cells your formulas
  point at. Check which references change before you accept it.
- **A value is hidden.** You don’t have access to that data. It isn’t zero.
  [Check your access](access.md).
