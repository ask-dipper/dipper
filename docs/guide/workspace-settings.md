---
title: Manage workspace settings
for: everyone
commands: [access.list, access.edit, access.person.invite, alert.list, alert.pause, alert.remove, routine.list, routine.pause, routine.remove, usage.status, ai.get, ai.key.set, ai.key.remove, ai.test, ai.set, theme.get, theme.series.set, stack.get, view.open]
---

# Manage workspace settings

Settings is split into two halves: **Your account**, where anyone updates their
own name, appearance and personal API tokens, and **Workspace**, where admins
manage people, groups, scopes, alerts, AI chat and monthly AI spend.

**Who can do this:** Everyone can open **Settings** from the account menu to
manage **Profile**, **Appearance** and **Tokens**. The **Workspace** pages
(**People**, **Groups and scopes**, **All tokens**, **All alerts**,
**AI chat** and **Usage**) are for admins. Developers and admins can also open **Stack**.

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

## Set up AI chat

Until an admin sets up chat, **Ask** in the top bar says why it isn’t available
and who can help. To set it up, open **Settings → AI chat**:

1. Create an API key for this workspace in the console of OpenAI, Anthropic,
   OpenRouter or Fireworks, and set a spending limit there. Use a company
   account, never a personal ChatGPT or Claude plan.
2. Beside the provider, choose **Add key**, paste the key and choose **Save
   key**. Dipper keeps it on its own server and never shows it again.
3. Pick an **AI model**. The list shows each model’s price.
4. Choose **Test connection**. It sends one short message, and the page shows
   about what that costs first.
5. Choose **Turn on**. Everyone can ask as soon as they reload the page.

To change a key, choose **Replace**. To stop using one, choose **Remove**, then
revoke it in the provider’s console too. **Turn off** stops chat and routines
for everyone. Conversations come back when you turn it on again. If you change
the model, conversations already started keep the model they had.

**A developer’s own AI plan** is separate. A developer who is also an admin can
chat from their Mac on their own ChatGPT plan, and the page shows the command.
Their sign-in stays on the Mac and never runs anyone else’s questions or
routines.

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

## Troubleshooting

- **You can’t remove a group or scope.** Dipper names the file that still relies
  on it — usually a Cube access policy, event or skill. Ask a developer to
  update that rule first, then try again.
- **The connection test fails.** Check that you copied the whole key, that it’s
  still active and that the provider account has credit. Some accounts can’t use
  every model, so try another.
- **In-app chat stopped answering mid-month.** Check **Settings → Usage** to see
  whether the workspace hit its monthly **Ceiling**. Ask whoever hosts your
  Dipper to raise it if needed.
- **You’re an admin, but can’t turn someone else’s alert back on.** Only an
  alert’s owner can resume or edit it; ask them to choose **Turn on** under
  **Alerts**.
