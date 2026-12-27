- Developers can keep history they copied from another pipeline. In a load's **History**, or in chat,
  Dipper checks the copied tables and shows the days with no rows. Once a developer confirms, it
  records the days as loaded, so the load goes on from there. The commands are
  `load.history.adopt.preview`, `load.history.adopt.apply` and `load.history.adopt.status`.
  Upgrade step: to use it, upgrade Dipper Connectors to a release with the `source_history_adopt` job.
