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

1. In **Apps**, choose **New spreadsheet**. Give it a name, such as *Revenue
   plan*, and choose **Create spreadsheet**.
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
6. If **Review draft** appears, your edit touched a result other people rely on.
   Review the before and after values, then choose **Publish**.

To work from a file instead, choose **Upload CSV**. You get an editable copy of
the file as it is today. It has no link back to the original.

## Which edits need review

Most edits save as you make them: formatting, scratch calculations and formulas
nothing else depends on. An edit that changes a protected result goes into
a shared draft instead, even when the cell you changed is on another tab. Other
people keep seeing the published result until you publish.

Discarding that draft restores the published result. It doesn’t undo the
ordinary edits that already saved.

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
