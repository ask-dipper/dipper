- Breaking: On Home, choose metrics under Add. Dates now takes any date filter an app does, such as
  month to date, last quarter, a fixed range, all dates or a comparison with last year, and keeps
  your metrics in place. `home.set` takes that filter as `range`, where null is all dates, and
  `home.metric.list` returns it, with `period` in the form datasets use. Upgrade step: in scripts
  that send `home.set` a `range`, send a date filter such as
  `{"operator":"in_last","count":4,"unit":"week","completed":true,"compare":"previous_period"}`.
  Saved weeks and months convert on their own. One that also counted the current week or month so
  far becomes the last weeks or months through yesterday.
