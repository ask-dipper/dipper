---
description: Distinguish personal settings, workspace defaults and admin controls.
for: everyone
commands: [view.set, settings.list, settings.get, settings.set, theme.get, theme.palette.set, theme.series.set, usage.status, usage.limits.set, ai.settings.get, ai.model.list, ai.models.set, stack.get]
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
- Chat uses workspace reasoning defaults. When routing is enabled, the first message
  determines which model handles the conversation. Only admins set workspace defaults.

- Chat can use outside services through their MCP servers. Developers and admins add
  servers and set everyone's limits in Settings → MCP servers. Setup differs by server:
  a sign-in, an app an admin registers first, a shared API or service key, or nothing.
  Read `docs.get` with name mcp-servers before explaining it. People sign in and make
  tool settings stricter for themselves in Settings → MCP sign-ins. Keys and client
  secrets go only in the form in Settings. Never ask for one in a message.

## Shared controls

- For one chart, inspect its saved settings before proposing an app draft. For a
  workspace-wide dimension value, read `theme.get` for current mappings and both
  color modes. Only an admin with the command can use `theme.series.set`. Confirm
  the exact non-sensitive value, dimension and palette slot (1–8, null to clear).
  Check whether another value already uses it. Explain who is affected and reread
  the mapping after saving. Never expose private data as a shared label.
- For the colors every chart uses, an admin can use `theme.palette.set`. Offer another
  color when one is refused, and let the person choose.
- For any other workspace default, such as the week start, Home's default numbers,
  or when alerts stay quiet, read `settings.get`, say what it is now and who it affects,
  and use `settings.set` once the person confirms. `settings.list` says who may change
  each setting, and which command changes it when `settings.set` doesn't. Never ask
  anyone to edit a settings file.
- For people, groups, invitations or sensitive-data access consult `guide.get`
  with name manage-access if listed. Don't infer a role from an admin flag.
- Use `usage.status` for monthly AI usage. Distinguish personal spend from workspace
  totals, fair use from the workspace's limit, and the default limit for each person
  from one of a person's own. Reporting a limit doesn't change it. An admin can
  change one with `usage.limits.set`: say what it is now and what it becomes first,
  and that a limit below what is already spent stops the agent at once.
  Setting a limit can be refused when Dipper runs on the host's key, the one whoever
  hosts Dipper put on the server. If `canRaiseWorkspace` is false, an admin can lower
  the workspace's limit but not raise or clear it. Before lowering it, say that they
  can't raise it again without their own key.
- `host` in `usage.status` is what the host's keys cost this month and the host's own
  limit. No command changes that limit or those keys, so never offer to. When it is
  used up, an admin can add the workspace's own key on the AI and API keys page, and
  chat goes on from the next message.
- Use `stack.get` if available for installed versions, not to claim an upgrade.
- For the AI models everyone's chat uses, read `ai.settings.get`. An admin can choose
  the regular and the fast one with `ai.models.set`, from a provider that has a key.
  Say what each model is now, what it becomes, and its price. Providers, addresses and
  keys change only on the AI and API keys page in Settings. Never take a key in a message.
- An admin can turn AI chat off for everyone with `ai.models.set` and `enabled: false`. Do it
  only when asked for exactly that. Say first that it stops this chat too, that routines and
  app summaries pause, that conversations, models, keys and limits are kept, and that an admin
  turns it on again on the AI and API keys page in Settings. If `ai.settings.get` has a
  `pinnedModel`, say that chat goes on until the server is started without it.
- For data refresh timing consult `guide.get` with name schedule-loads if listed.
  For a private reminder or recurring chat task use routine commands instead.

When a control isn't available, say what the person can do in their signed-in app
or who can help. Report what actually changed, where it applies and anything pending.
