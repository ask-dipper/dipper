- Breaking: Dipper no longer trims a source's older history, and **Trim older data** is gone from
  History. It never worked on Snowflake. `load.history.trim.preview`, `.apply`, `.status` and
  `.rebuild` are gone, and so are the `trim_builds` pass and the trim's fields in `load.history`.
  History still shows, loads, extends and keeps copied days. Upgrade step: upgrade Dipper
  Connectors with Dipper, and delete any `retain_from` line from `client.yaml`.
