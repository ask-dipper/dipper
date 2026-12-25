- Breaking: one pair of commands now changes everything about when a load runs. `load.schedule.preview`
  and `load.schedule.apply` also take a `cadence`, an `at` time, or both, so those changes can go in a
  batch, show the next starts and warnings first, and be undone. `load.cadence.preview`,
  `load.cadence.set` and `load.time.set` are gone. Upgrade step: in scripts, send
  `{"changes": [{"load": …, "schedule": …, "cadence": …, "at": …}]}` to `load.schedule.preview`, then
  the same with its `version` to `load.schedule.apply`. A routine that was allowed to change a load's
  cadence or time asks once more.
