- Breaking: the workspace no longer owns routines. `routine.transfer`, `routine.take`,
  `routine.lend`, managers and lent sign-ins are gone, and a `routines` section in `access.yaml` is
  ignored and grants nothing. Each routine the workspace owned goes back to whoever handed it over,
  paused, with lent sign-ins ended, waiting work stopped and a new chat for its next run. Its old
  chat opens only for people invited to it. One whose owner has left stays paused until an admin
  removes it. Upgrade step: ask each owner to turn their routine back on or remove it, and delete
  the `routines` section from `access.yaml`.
