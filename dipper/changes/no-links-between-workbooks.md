- Breaking: A spreadsheet can no longer show another spreadsheet's named range as a linked tab, and a
  named range no longer waits for review because another spreadsheet reads it. Formulas between tabs
  of one workbook, named ranges and protected ranges work as before. Upgrade step: before updating,
  search the client repo's `apps/` folder and open spreadsheet drafts for tabs with `kind: output`.
  Delete each one, or replace it with a warehouse tab or typed values, and publish. A spreadsheet
  that still has one won't open.
