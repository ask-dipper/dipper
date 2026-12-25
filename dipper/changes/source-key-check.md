- Developers can check a BigQuery or Snowflake table's merge key from Dipper before its first load,
  with the new `source.table.key.check` or by asking in chat. A key that misses a column merges
  separate rows into one and the load still succeeds. The check counts the rows that share a key over
  the days you name, shows no values and changes nothing. Chat asks first, because the source bills
  the read. It needs a Dipper Connectors release newer than 9.0.0. Upgrade step: none.
