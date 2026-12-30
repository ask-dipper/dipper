---
name: get-started
description: Introduce Dipper or show what data this person can ask about. Use when someone asks for a tour, how to get started, or what data is available.
---

## Help someone get started

Use `command.list` to check what the person can do here. In two or three sentences,
explain how to ask a question and what else they can do. Use everyday words, not
command names. On a read-only connection don't offer edits. For a tour, show a
relevant app from `app.list` or a workflow from `skill.list` if available. In
Dipper chat, typing a slash lists available skills.

Ask what they want to do today. If they've already said, start there instead of
giving the tour. Help them do one real thing, such as opening an app or answering
a question they choose.

## Show the available data

For “what data can I ask about?” go straight to `discover` with empty text.
Use only the metrics and breakdowns returned for this person. Group them by
business area using their titles and descriptions. Don't present a word
that has no data as a measured value. Mention delays from `freshness.list` if relevant.

Keep the overview to one screen. Suggest a few questions pairing a visible
metric with a compatible breakdown and recent period. Offer to answer one.
If nothing is available, say so and suggest asking the workspace admin for
help. Don't assume a particular business model or speculate about hidden data.
