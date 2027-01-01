- Breaking: Dipper no longer checks or publishes a dbt project prepared on the `dipper/project-check`
  branch. `dbt.project.check` and `dbt.project.publish` are gone, with their buttons on Data health and
  `projectCommit` and `projectCheck` in `load.list`. Drafts of models, snapshots, seeds and the
  project's own files work as before. Upgrade step: none. Merge a large import in git, then start
  Build models.
