- Breaking: Dipper no longer has notes, events or a description of the company. The `note.*`,
  `event.*` and `context.*` commands, the What Dipper knows page, event markers on charts and the
  Set up Dipper skill are gone, and chat, Claude and ChatGPT no longer read any of them. Metrics,
  their definitions and skills stay as they were, and a chart layer can still mark dates from a
  dataset. What people wrote stays in the database, where nothing reads it. An `events` option in
  an app file does nothing. `context.upgrade` is gone, and
  `context.upgrade.preview` is now `skill.upgrade.preview`. Upgrade step: take `note.`,
  `event.` and `context.` commands out of scripts, skills, functions and routines
  (`skill.upgrade.preview` lists the skills and routines that name them), take
  `set-up-dipper` out of `skills.off` in `dipper.config.yaml`, and delete `events.yaml`,
  `context.md`, `terms.yml` and `terms/` from the client repo.
