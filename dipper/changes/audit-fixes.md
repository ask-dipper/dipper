- Bars whose names round to the same text, such as two prices shown as $130, no longer draw on top of
  each other, and the dots on hover sit on narrow grouped bars. Upgrade step: none.
- Copying a component whose SQL reads several tables separated by commas now reads the copy's own
  data for all of them. Before, all but the first could still read the original app's data.
  Upgrade step: check the data of components copied before this if their SQL lists tables that way.
- A missing date in a table that Dipper's Python returns is now empty, not the text "NaT".
  Upgrade step: none.
- Type errors in a custom app that are too long to check no longer appear in part, which could quote
  a file outside the app. Upgrade step: none.
