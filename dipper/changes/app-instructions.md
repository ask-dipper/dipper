- Breaking: how an app must be changed is now written on the app, under **Instructions…** in its "⋯"
  menu, or for every app in Settings. Dipper reads both before it first changes an app in a chat,
  and the app's win where they disagree. Skills that applied by themselves are gone: every skill is
  one you ask for, only admins and developers publish shared ones, and the command `skill.resolve`
  is removed. Upgrade step: old automatic skills stop applying when you upgrade. Straight after, run
  `dipper validate`, which names each one. Copy its text to the app it was for or to the workspace's
  `instructions` setting, or make it a skill people ask for by removing `type`, `activation` and `applies`.
  Everyone who can open an app can read its instructions, so check a skill that was limited to some
  groups before you move its words.
