- Breaking: Dipper no longer has notes, events or a description of the company. The `note.*`,
  `event.*` and `context.*` commands, the What Dipper knows page, event markers on charts and the
  Set up Dipper skill are gone, and chat, Claude and ChatGPT no longer read any of them. Metrics,
  their definitions and skills stay as they were, and a chart layer can still mark dates from a
  dataset. The update permanently deletes every
  note and event people wrote, so back up the database first if you want them. An `events` option in
  an app file does nothing. Upgrade step: take `note.`,
  `event.` and `context.` commands out of scripts, skills, functions and routines, take
  `set-up-dipper` out of `skills.off` in `dipper.config.yaml`, and delete `events.yaml`,
  `context.md`, `terms.yml` and `terms/` from the client repo.
