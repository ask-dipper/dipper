---
title: Manage workspace settings
for: everyone
commands: [whoami, person.name.set, person.fluency.set, access.list, access.edit, access.person.invite, routine.list, routine.pause, routine.remove, usage.status, usage.totals, usage.audit, usage.limits.set, ai.settings.get, ai.model.list, ai.models.set, source.key.list, settings.list, settings.get, settings.set, theme.get, theme.palette.set, theme.series.set, stack.get, view.open]
---

# Manage workspace settings

Settings is split into two halves: **Your account**, where anyone updates their
own name, appearance, personal API tokens, connected apps and sign-ins to outside services, and
**Workspace**, where admins manage people, groups, scopes, AI models, API keys, routines, MCP servers
and monthly AI
spend. Developers find a few pages there too.

**Who can do this:** Everyone can open **Settings** from the account menu to
manage **Profile**, **Appearance**, **Tokens**, **Apps and devices** and **MCP sign-ins**. The
**Workspace** pages (**People**, **Groups and scopes**, **AI and API keys**, **All tokens**,
**All apps and devices**, **All routines** and **Usage**) are for admins. Developers and admins can
also open **MCP servers** and **Stack**. Developers who aren’t admins get **Keys to your tools**
in place of **AI and API keys**: the
[keys to your other tools](#add-keys-to-your-other-tools), and nothing about AI models or spending.

## Your account settings

Open your account menu in the top right corner and choose **Settings**:

- **Profile:** Add or update your display name, check your sign-in email and see
  your role, groups and workspace admins. You can also ask Dipper in chat about
  your role or to change your name. If chat masks email addresses, look in Profile
  or run `dipper whoami` to see them.
- **How technical Dipper talks:** Also under **Profile**. Move the slider to
  **Not technical**, **Good with data**, **Technical** or **Data engineer**, and
  read the same answer in each one's words. It changes how Dipper talks to you in
  chat and on its pages, never what you can see or do. In **Data & safety** on a custom app,
  choose **Show technical details** to switch the words just once. You can also tell Dipper in chat to be more
  or less technical. Claude and ChatGPT are asked to match it when they use Dipper, from
  the next time they connect, though their own settings may win.
- **Appearance:** Switch between **Light**, **Dark** and **System** mode, and
  pick an accent color (**Coral**, **Tangerine**, **Forest**, **Ocean**,
  **Grape** or **Graphite**). Appearance applies to your current browser only.
- **Tokens:** Create read-only personal API tokens (lasting 7, 30 or 90 days)
  for local tools like Claude Code and [the `dipper` command in CI](terminal.md), or revoke tokens you no longer need. Each
  token is shown only once when you choose **Make token**, and can only read
  data you already have access to.
- **Apps and devices:** Copy the address that
  [connects Dipper to Claude or ChatGPT](external-chat.md). See the apps you let act as you and the
  browsers and command lines you're signed in on. Choose **Disconnect** or
  **Sign out** to end one at once, for example after losing a laptop.
- **MCP sign-ins:** Sign in as yourself to the outside services your workspace
  added, and choose what Dipper may do there for you.
  See [Use other services in chat](mcp-servers.md).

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
  custom sensitive-data scopes with **Add scope**; the built-in `pii`
  and `warehouse` scopes can have their descriptions edited, though they can’t be renamed or
  removed.
- **Rename or remove safely:** Open the **…** menu beside any custom group or
  scope and choose **Rename…** or **Remove…**. Renaming updates every file that
  references it in one step. Dipper blocks removing a group if it would leave an
  event, skill or data policy with no group at all, and blocks removing a scope
  while any data policy still names it — telling you which file to update first.

## Choose AI models and enter keys

Admins open **Settings → AI and API keys**. While chat can’t answer, a line at the top
says why, with a button for the next step.

1. **Add a provider’s key.** Under **AI providers**, choose **Add provider** and
   pick one Dipper comes with, such as Anthropic, OpenAI or OpenRouter. Paste
   the key. Dipper checks it with the provider before saving it. **Enter keys
   only on this page, never in a chat message.**
2. **Choose the regular and the fast model.** The regular model answers most
   questions. The fast one writes app summaries and, if you switch it on,
   answers simple questions. The list comes from your provider and shows each
   model’s price. Choose **Try it** to check that a model answers.
3. **Add a key for Jev, if you want one.** Jev decides which questions are
   simple, and when a change is one you already asked for, so Dipper needn’t ask
   again. Your messages, and what a change you asked for would do, go to
   TypeSafe, which runs Jev. Check its data retention setting first.

**Your host’s key.** A provider marked **Your host’s key** runs on a key set by
whoever hosts your Dipper. Only they can change or remove it. Choose **Use your
own key** to run on yours instead. If you later remove yours, Dipper goes back
to your host’s key if there is one. On your host’s key, Dipper runs only models
whose price it knows. A model you priced yourself, or a free one, needs your own
key.

Changes apply from the next message. A new regular model is for new
conversations: ones already under way keep theirs.

**To use your own gateway or a model you host,** choose **Add provider**, then
**Another provider, by its address…**. It can be any service that takes OpenAI
or Anthropic requests. Give it a name, its base URL and its request format. For a model Dipper doesn’t know, enter its price, so
your spending limits count it. A key belongs to the full address it was entered for.
If you change any part of a provider’s address, enter its key again.

Everything people ask, and the results Dipper reads to answer, goes to the
provider you choose. Check that provider’s terms before you add it.

You can also ask Dipper in chat which models you use, or to change them. Keys
and addresses change only on this page.

### Add keys to your other tools

**Keys to your tools** is for admins and developers. Admins find it on the same page, and
developers who aren’t admins open **Settings → Keys to your tools**. It lists every key Dipper uses to reach
another tool, such as Shopify or Klaviyo, with who entered it and when. Choose
**Add key**, then say what the key is for:

- **Loading data** keeps the tool’s tables in your warehouse up to date.
  Entering a key doesn’t turn a source on: a developer chooses **Turn on**
  beside it and picks what to load ([connect a tool](connect-a-tool.md)).
- **Reading** lets saved functions
  [look something up in the tool](investigate-a-change.md#read-from-another-tool).
  A developer or an admin adds it, with the tool’s address and a read-only key. In chat, Dipper
  can look up the address and show the form filled in.
- **Making changes** lets saved functions change something in the tool, such as
  pausing an ad. Only developers and admins can run those functions, and people
  an admin names.

A key only does what it was added for, so a tool can have one for each.

### Turn AI chat off

To stop AI for the whole workspace, switch **AI chat** off under **Models** on the
same page, then confirm. **Ask** stops for everyone, and routines and app
summaries pause. An answer already under way finishes. Conversations, models,
keys and limits are kept, and apps, metrics and search work as before.

Switch it on again whenever you like: everything comes back as it was, and a
routine that missed its time in the last week runs once. A one-time routine more
than a week late is paused instead, and says why.

While it’s off, you can still change models and use **Try it**. If the page says
the server was started with a model, chat goes on until whoever hosts your Dipper
starts it without one.

You can also ask Dipper in chat to turn it off. Chat that is off can’t turn itself
on again, so an admin does that on this page.

### Turn shared chats off

People can [invite coworkers into a chat](ask-a-question.md#ask-together), and everyone
in it sees all of it, including numbers and personal data they can’t normally see. If
that doesn’t suit your company, switch **Shared chats** off under **Models** on the
same page, then confirm. Everyone invited to a chat loses it at once, and owners keep
theirs. Switching it on again gives people back the chats they were in.

## Set spending limits

Under **Spending limits** on the same page, enter an amount in US dollars a
month, or ask Dipper in chat:

> Limit everyone to $20 a month, and give sam@acme.com $40.

- **Workspace:** At this amount, Dipper stops answering everyone until next
  month.
- **Each person:** Someone who reaches it waits until next month, and everyone
  else carries on.
- **One person:** Give someone a different amount in their row under **Settings →
  Usage**.

Leave an amount blank for no limit. With $0, nobody it covers can use AI in
Dipper. A limit below what is already spent stops Dipper straight away. An
answer under way finishes, so the month can end slightly above a limit. Jev’s
cost isn’t counted.

### When Dipper runs on your host’s key

Your host can set a monthly limit of their own for what their keys may cost. You
see it as **On your host’s keys**, but only they can change it. When it is used
up, Dipper stops answering on their keys until next month. To keep going now,
add your own key: it works from the next message, and what you spend on it never
counts toward your host’s limit.

If your host hasn’t decided on a limit, you can lower the **Workspace** limit
but not raise or clear it while Dipper runs on their key. With your own key on
every model you use, you can raise it yourself. Before Dipper goes back to your
host’s key, lower it again to what it was there.

## Monitor routines, tokens and AI usage

Admins also have workspace-wide oversight without reading anyone’s private
conversations:

- **All routines:** See every routine in the workspace, alerts included, with its owner,
  schedule, state, last run and AI spend. You can **Pause** or **Remove** any of them, though only
  the owner can edit one, turn it back on or read its results. For one
  [the workspace owns](routines.md#hand-a-routine-to-the-workspace), that’s every admin and developer
  with at least its access. You never see private prompts or chat history.
- **All apps and devices:** Review everyone's connected apps and sign-ins, and
  end any of them.
- **All tokens:** Review every active personal API token across the workspace
  and **Revoke** any that shouldn’t stay active.
- **Usage:** Check this month’s spend against the **Workspace limit**, any
  **Fair use** allowance, and **By person** (answers, cost and each person’s
  limit, never what anyone asked). Above **Fair use**, chat keeps running and
  tracks overage. At a [limit](#set-spending-limits), new in-app chat runs pause
  until next month while apps and
  [Claude or ChatGPT connections](external-chat.md) keep working. To see which parts of Dipper are
  used and how often, ask Dipper for the usage totals: they count people and name nobody.
- **Who changed what:** Dipper records shared changes, approvals, access changes and
  downloads. There isn’t a page for this record yet. Admins and developers can read
  it [from a terminal](terminal.md) with `dipper usage.audit`. It names who acted and when, the approval that let it go ahead,
  and whose access changed. For a [shared chat](ask-a-question.md#ask-together) it gives the
  chat’s ID and who was added or lost it, never its title. It never shows what anyone read or
  asked.
- **MCP servers:** Admins and developers add the outside services chat can use,
  save their keys and set [what their tools may do](mcp-servers.md#choose-what-tools-may-do)
  for everyone.
- **Stack:** Admins and developers can see which versions of Dipper and Dipper
  Connectors the workspace runs, and whether an update is out. **Before you update**
  lists breaking changes and the steps they need. Choose **Check for updates** to
  look again.

## Change the workspace’s defaults

Ask Dipper in chat to change what everyone starts with. It says what the setting
is now, asks you to confirm and saves the change under your name:

- **Admins and developers:** the first day of the week, Home’s default numbers
  and when they refresh, the hours alerts stay quiet and which built-in skills are
  offered.
- **Admins:** the colors every chart uses, the
  [AI models](#choose-ai-models-and-enter-keys), the
  [spending limits](#set-spending-limits) and when Dipper
  [suggests a routine or skill for repeated work](what-dipper-knows.md#have-dipper-do-work-you-repeat).
  You can also let the fast AI model group similar work. It’s off to start with. Turned on,
  it sends the provider the times, command names and names of what people worked on, only
  for people who said yes to suggestions.
- **Developers:** the reporting time zone, before any source is on, and how the
  loading service builds and keeps data.

Ask “show me the workspace settings” to see them all, with who can change each.

## Troubleshooting

- **You can’t remove a group or scope.** Dipper names the file that still relies
  on it — usually a Cube access policy, event or skill. Ask a developer to
  update that rule first, then try again.
- **In-app chat stopped answering mid-month.** The message says whether the
  workspace, your host’s keys or only you reached a limit. An admin can raise the
  workspace’s or yours under **Settings → AI and API keys**. For your host’s, an
  admin adds your own key there.
- **You can’t raise the workspace limit.** Dipper runs on your host’s key, and
  they haven’t set a limit for it.
  [Add your own key](#when-dipper-runs-on-your-hosts-key), or ask your host.
- **A provider says “Enter the key again”.** Its address, or a secret on your
  Dipper server, changed since the key was saved. Enter the key once more.
- **The page won’t take a key.** Sign in to Dipper on the web first. If it still
  won’t, your Dipper has no place to keep keys: ask whoever hosts it.
- **You’re an admin, but can’t turn someone else’s routine back on.** Only a
  routine’s owner can resume or edit it; ask them to choose **Turn on** under
  **Routines**. If the workspace owns it, ask an admin or developer who looks after it.
