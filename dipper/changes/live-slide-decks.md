- Breaking: Slide decks save live. Each change, by hand, in chat, from the CLI or through MCP, is saved at once and
  everyone who can open the deck sees it within a few seconds, with no draft and nothing to publish. The page says
  whether your changes are saved, **Undo** takes back your own, and **Restore** in History saves an earlier version
  straight away. A deck with an open draft keeps it, with Review, Publish and Discard, until you publish or discard it.
  Upgrade step: publish or discard the drafts of decks people still need. In scripts that change a deck, remove
  `draft.publish`, `draft.undo` and `draft: true` after `app.create`, `app.copy` and `app.edit`, which now answer with
  the saved deck (`live: true`) in place of a draft.
