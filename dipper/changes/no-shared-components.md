- Breaking: custom components are no longer shared across apps. Ask Dipper to copy one into another app
  instead. `app.component.share`, `.unshare`, `.list`, `.shared` and `.shared.bundle` are gone, and a
  chat answer is always drawn by a built-in chart or table. An app with a card whose `source` starts
  with `workspace.` doesn't open. Upgrade step: before updating, in the client repo, find such cards
  with `grep -rn "source: workspace\." apps`. For each, copy `components/<name>/` to
  `apps/<app>/components/<name>/`, with hyphens in place of underscores in the folder's name, and set
  `source` to `components/<name>/index.tsx`. Publish or discard drafts that have such a card.
