- Breaking: the commands `lake.move.preview` and `lake.move.start` are gone, so a lake's move to a
  bucket, or back to disk, is one job for the host. Dipper Connectors' `lake-cutover` already copied
  and checked the files itself while the lake stayed live
  ([Switch Cube during a lake move](../docs/new-client.md#switch-cube-during-a-lake-move)).
  Upgrade step: update Dipper before the next Dipper Connectors release, whose `contract.json` no
  longer has the section older Dipper releases ask for. To move a lake, ask the host to run
  `lake-cutover`.
