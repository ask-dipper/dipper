---
title: Manage workspace settings
for: everyone
commands: [access.list, access.edit, access.person.invite, alert.list, alert.pause, alert.remove, routine.list, routine.pause, routine.remove, usage.status, settings.list, settings.get, settings.set, theme.get, theme.palette.set, theme.series.set, stack.get, view.open]
---

# Manage workspace settings

Settings is split into two halves: **Your account**, where anyone updates their
own name, appearance and personal API tokens, and **Workspace**, where admins
manage people, groups, scopes, alerts and monthly AI spend.

**Who can do this:** Everyone can open **Settings** from the account menu to
manage **Profile**, **Appearance** and **Tokens**. The **Workspace** pages
(**People**, **Groups and scopes**, **All tokens**, **All alerts** and
**Usage**) are for admins. Developers and admins can also open **Stack**.

## Your account settings

Open your account menu in the top right corner and choose **Settings**:

- **Profile:** Add or update your display name, check your sign-in email and see
  your role, groups and workspace admins.
- **Appearance:** Switch between **Light**, **Dark** and **System** mode, and
  pick an accent color (**Coral**, **Tangerine**, **Forest**, **Ocean**,
  **Grape** or **Graphite**). Appearance applies to your current browser only.
- **Tokens:** Create read-only personal API tokens (lasting 7, 30 or 90 days)
  for local tools like Claude Code, or revoke tokens you no longer need. Each
  token is shown only once when you choose **Make token**, and can only read
  data you already have access to.

## Manage people, groups and scopes

Admins control who can sign in and what they can see under **Workspace**:

- **People:** [Add and invite colleagues](access.md#add-a-colleague), change
  roles, resend invitations with **Send again**, or remove someone. Every edit
  saves immediately and applies on their next page load. Tick checkboxes to
  update several people at once using **Add to group**, **Remove from group**,
  **Give scope**, **Take scope** or **Set role**. Nobody can change or remove
  themselves.
- **Groups and scopes:** Create groups (such as `finance` or `marketing`) with
  **Add group** and attach scopes that everyone in the group inherits. Create
  custom sensitive-data scopes with **Add scope**; the built-in `pii` and `lake`
  scopes can have their descriptions edited, though they can’t be renamed or
  removed.
- **Rename or remove safely:** Open the **…** menu beside any custom group or
  scope and choose **Rename…** or **Remove…**. Renaming updates every file that
  references it in one step. Dipper blocks removing a group if it would leave an
  event, skill or data policy with no group at all, and blocks removing a scope
  while any data policy still names it — telling you which file to update first.

## Monitor alerts, routines, tokens and AI usage

Admins also have workspace-wide oversight without reading anyone’s private
conversations:

- **All alerts:** See every alert in the workspace with its owner, schedule,
  state and last run. You can **Pause** or **Remove** any alert, though only the
  owner can edit it, turn it back on or read its run results.
- **Routines:** There isn’t a separate Routines settings page yet — ask Dipper
  in chat to list everyone’s routines, or to pause or remove one. As with
  alerts, you see owners, schedules and spend, never private prompts or chat
  history.
- **All tokens:** Review every active personal API token across the workspace
  and **Revoke** any that shouldn’t stay active.
- **Usage:** Check this month’s **Spent so far**, **Fair use** allowance,
  **Ceiling**, **Overage** and the **By person** breakdown (answers and cost,
  never what anyone asked). Above **Fair use**, chat keeps running and tracks
  overage; at the **Ceiling**, new in-app chat runs pause until next month while
  apps and [Claude or ChatGPT connections](external-chat.md) keep working.
- **Stack:** Admins and developers can check the workspace’s Dipper and
  Pipelines versions and see whether newer Pipelines releases are available.

## Change the workspace’s defaults

Ask Dipper in chat to change what everyone starts with. It says what the setting
is now, asks you to confirm and saves the change under your name:

- **Admins and developers:** the first day of the week, Home’s default numbers
  and when they refresh, the hours alerts stay quiet, which built-in skills are
  offered, and the AI models chat uses. A new AI model is used once Dipper next
  restarts.
- **Admins:** the colors every chart uses, and lowering the monthly AI amounts.
- **Developers:** the reporting time zone, before any source is on, and how the
  loading service builds and keeps data.

Ask “show me the workspace settings” to see them all, with who can change each.

## Troubleshooting

- **You can’t remove a group or scope.** Dipper names the file that still relies
  on it — usually a Cube access policy, event or skill. Ask a developer to
  update that rule first, then try again.
- **In-app chat stopped answering mid-month.** Check **Settings → Usage** to see
  whether the workspace hit its monthly **Ceiling**. Ask whoever hosts your
  Dipper to raise it if needed: an admin can only lower it.
- **You’re an admin, but can’t turn someone else’s alert back on.** Only an
  alert’s owner can resume or edit it; ask them to choose **Turn on** under
  **Alerts**.
