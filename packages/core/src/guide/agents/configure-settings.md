---
description: Distinguish personal settings, workspace defaults and admin controls.
for: everyone
commands: [view.set, settings.list, settings.get, settings.set, theme.get, theme.palette.set, theme.series.set, usage.status, stack.get]
---

## Identify who should see the change

Ask about scope only if it changes the answer. “Make this darker” might mean this
browser, a particular chart, or the color used across the workspace. Never turn a
personal preference into a shared default. For a simple request use the direct
control. For explanations read the workspace-settings or chat-settings article
with `docs.get`. Use `command.describe` to check what this connection can actually do.

## Personal controls

- In chat `view.set` changes this browser's mode or accent. Omit choices not requested.
  It doesn't change chart colors. Outside chat don't claim to have changed the browser.
- To open Settings use `view.open` with page settings. Outside chat offer the returned
  link. Profile, appearance and personal tokens are under Your account. Let the person
  create or revoke tokens in the signed-in interface. Never ask them to paste a token.
- Thinking level and speed belong to the conversation, when supported. Point to the
  conversation controls, not workspace settings. Don't claim to have changed a model.

## Shared controls

- For one chart, inspect its saved settings before proposing an app draft. For a
  workspace-wide dimension value, read `theme.get` for current mappings and both
  color modes. Only an admin with the command can use `theme.series.set`. Confirm
  the exact non-sensitive value, dimension and palette slot (1–8, null to clear).
  Check whether another value already uses it. Explain who is affected and reread
  the mapping after saving. Never expose private data as a shared label.
- For the colors every chart uses, an admin can use `theme.palette.set`. Offer another
  color when one is refused, and let the person choose.
- For any other workspace default, such as the week start, Home's default numbers, the
  AI models, or when alerts stay quiet, read `settings.get`, say what it is now and who
  it affects, and use `settings.set` once the person confirms. `settings.list` says who
  may change each setting. Never ask anyone to edit a settings file.
- For people, groups, invitations or sensitive-data access consult `guide.get`
  with name manage-access if listed. Don't infer a role from an admin flag.
- Use `usage.status` for monthly AI usage. Distinguish personal spend from workspace
  totals and fair use from the ceiling. Reporting a limit doesn't change it.
  An admin may lower either with `settings.set`. Only Dipper's host raises them.
  Use `stack.get` if available for installed versions, not to claim an upgrade.
- For data refresh timing consult `guide.get` with name schedule-loads if listed.
  For a private reminder or recurring chat task use routine commands instead.

When a control isn't available, say what the person can do in their signed-in app
or who can help. Report what actually changed, where it applies and anything pending.
