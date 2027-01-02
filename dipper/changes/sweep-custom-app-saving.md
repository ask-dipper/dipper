- `dipper.tables.find` and `app.table.find` match a column that holds a list or an object only when all
  of it equals the filter. In Postgres, a list that only contained the filter's values matched too.
  Upgrade step: none.
- Saving a record or a preference that Postgres can't keep, such as text that ends in half of an emoji,
  now says so instead of failing as an error in Dipper. Upgrade step: none.
- A custom app's checks no longer take words on a page, such as `Change from "old" to "new"`, for an
  import. They say which table file has an alias that can't be read, and which file is too large.
  Upgrade step: none.
- A file with a long blank stretch after `import` no longer makes Dipper stop answering while it checks
  a custom app or component. Upgrade step: none.
