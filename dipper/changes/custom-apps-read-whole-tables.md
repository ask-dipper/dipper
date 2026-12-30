- Breaking: in a custom app, `dipper.tables.find` without a limit returns every matching record,
  instead of the newest 100, and fails past 10,000. `dipper.tables.page` reads a page and says how
  many records match. `app.table.find` takes an `offset` and a `limit` of up to 10,000, and
  returns the `total`. Upgrade step: pass a `limit` to `dipper.tables.find` in an app that relied
  on getting the newest 100.
