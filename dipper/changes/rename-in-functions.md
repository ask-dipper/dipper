- Renaming a metric, segment, dimension or cube now updates the saved Python functions that name it,
  and open drafts of them. Before one is removed, Dipper names the functions that use it. In a
  custom app's Python, a rename no longer touches code such as `orders.count()`. Upgrade step: none.
