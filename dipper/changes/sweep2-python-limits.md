- A code run that prints or answers with half a split character, such as part of an emoji, keeps its
  result, with � in that place. Before, the whole run was lost. Upgrade step: none.
- A code run's table takes NumPy's long numbers, and shows NumPy dates in plain rows as dates, not
  huge numbers. Upgrade step: none.
- `trend` and `anomaly` work on a series of many thousands of periods, which used to run out of
  memory. Upgrade step: none.
