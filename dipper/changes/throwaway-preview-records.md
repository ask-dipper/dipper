- Breaking: records saved while previewing the draft of a custom app, or of a dashboard with custom
  cards, are now throwaway. Publishing or discarding the draft deletes them, on a first publish too.
  They are no longer copied to the live app or kept for 30 days. The command `app.table.restore` is
  gone, as are `records` on `app.publish` and `kept` on `app.table.find`. Live records don't change.
  **Upgrading permanently deletes the records kept from earlier drafts.** Upgrade step: before
  upgrading, restore any kept records you need with `app.table.restore`, and publish a new app whose
  draft records should go live. Then restart the web server, or run `dipper stack.migrate`, and
  remove these from scripts.
