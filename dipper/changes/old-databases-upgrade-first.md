- Breaking: Dipper updates a database only from 0.18.0 or later, and refuses an older one without
  changing it. It no longer converts old Home layouts, AI keys kept in files, or company
  descriptions, events and business terms kept in the client repo. The commands `context.upgrade`
  and `context.upgrade.preview` are gone, and `stack.migrate` no longer takes `checkContext`.
  Upgrade step: from a version before 0.18.0, move to 0.18.0 and run `stack.migrate` and
  `context.upgrade` there first ([guide](../docs/context-upgrade.md)). From 0.18.0, run
  `context.upgrade` there if any automatic skill still lacks a type and title, then update and run
  `stack.migrate`.
