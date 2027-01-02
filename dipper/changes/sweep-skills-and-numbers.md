- A number in a chat answer keeps its card when a word such as "bookings" or "months" follows it.
  Dipper used to read the word's first letter as billion or million. Upgrade step: none.
- `theme.series.set` changes or clears a color whose value `colors.yaml` writes without quotes, such
  as `true` or `2026`. It used to say it had, and left the old one in place. Upgrade step: none.
- `skill.save` refuses a name a workspace skill has even while that skill's file has a mistake in it,
  since the saved skill could never run. A skill's blank description or title is now a mistake too,
  which `dipper validate` names in a workspace skill. Upgrade step: none.
- `skill.switch` keeps the format of the file it changes. Upgrade step: none.
- `ai.ask` takes blank text from the AI model as an empty cell, and refuses a date that isn't on the
  calendar, such as February 30. Upgrade step: none.
