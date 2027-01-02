- In a spreadsheet, a formula that fills several cells, such as `=SEQUENCE(3)`, now counts in all of
  them. Dipper reads each cell's result, and a change that reaches a protected range through those
  cells waits for review instead of publishing at once. Upgrade step: none.
- A spreadsheet formula that is true or false now reads as true or false, not 1 or 0. Upgrade step: none.
- Chat can repair a spreadsheet that has a circular reference, as long as it has no named ranges and
  no draft. Upgrade step: none.
- Deleting a spreadsheet row or column whose cells differ in the draft now stays in the draft, and so
  does changing such a cell in the same edit that moves it. Undoing either used to publish the draft's
  values. Upgrade step: none.
- A named range still counts as used when the formula also names a tab with a double quote in it.
  Upgrade step: none.
