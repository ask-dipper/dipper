- `explain_factors` no longer calls a factor a clear link because of rounding, when the outcome
  never changes or is an exact sum of other columns. Upgrade step: none.
- `predict_outcome` takes true and false for a yes or no column, and shows the sign of numbers
  below zero when a scenario goes past the data. Upgrade step: none.
- `trend`, `anomaly`, `explain_factors` and `predict_outcome` stop on a row with no period. Before,
  they read it as the latest period. Upgrade step: none.
- `test_difference` and `cluster` work on tables stacked with `pd.concat`. Upgrade step: none.
- Very small numbers in a statistic's summary show their real size: 1.2e-10 read as 1.2e-1.
  Upgrade step: none.
- A length of time in a code run's table is text, such as `3 days 00:00:00`, not a broken date, and a
  function's table with no rows keeps each column's type. Upgrade step: none.
- A code run that a cancelled task or another non-standard exception stops now reports the error.
  Before, it looked like it had finished. Upgrade step: none.
- `trend` stops with a clear message when `season_length` is below 1. Before, 0 found the length, as
  leaving it out still does. Upgrade step: leave `season_length` out instead of giving 0.
- `anomaly` works without a period on a table with a column named like one it adds, such as `group`.
  Upgrade step: none.
