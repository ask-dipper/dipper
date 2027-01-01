- Breaking: Dipper updates a database only from 0.18.0 or later, and refuses an older one without
  changing it. It no longer converts old Home layouts, AI keys kept in files, or company
  descriptions, events and business terms kept in the client repo. `stack.migrate` no longer takes
  `checkContext`. Upgrade step: from a version before 0.18.0, move to 0.18.0 and run `stack.migrate`
  there first ([guide](../docs/context-upgrade.md)). From 0.18.0, just run `stack.migrate`.
