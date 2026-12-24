---
title: Choose how much Dipper thinks
for: everyone
commands: [conversation.options, conversation.set]
---

# Choose how much Dipper thinks

You can trade speed for care. For “How many orders yesterday?” a quick reply is
fine. For “Why did our refund rate double in March?” it’s worth letting Dipper
think longer and check more before it answers. The thinking level sets that
balance for each conversation.

**Who can do this:** Anyone using chat can choose when Dipper asks before a
change, and can choose a thinking level when the AI model your workspace
uses offers a choice. A separate speed control exists for developers on some
local setups. Most people never see it.

## Set the thinking level

1. At the bottom of the chat box, open the thinking level menu — it shows the
   current level, normally **High** for a new conversation.
2. Pick a level closer to **Faster** or **Deeper**. Your next message uses the
   new setting, and you can switch again at any point in the chat.

## Change response speed

Developers running a supported local Codex chat also see a bolt icon at the top
of the conversation. Click it to cycle through **Standard**, **Fast** and, where
enabled, **Ultrafast**. The bolt turns orange for Fast and fills in for
Ultrafast. Speed and thinking level are independent, so changing one leaves the
other alone.

## Choose when Dipper asks before a change

Before Dipper makes a change that takes effect straight away, such as publishing
an app, it can ask you first. The shield icon at the top of the conversation
sets when:

- **Manual:** Dipper asks before each change.
- **Auto:** Dipper makes a change without asking when your messages in this
  conversation already asked for it, and asks when it isn’t sure. To decide,
  Dipper sends your recent messages and the proposed change to TypeSafe. Your
  workspace offers Auto only once an admin has added
  [a key for Jev](workspace-settings.md#choose-ai-models-and-enter-keys).
- **Approve all:** Dipper makes changes without asking. The shield turns orange
  while this is on.

A new conversation starts in **Auto** when your workspace offers it, and in
**Manual** when it doesn’t.

In every mode, Dipper still asks before:

- deleting data in the warehouse
- changing who can sign in, their roles or groups, tokens, or source keys
- changing the workspace’s AI models or spending limits
- changing who can see an app or a cube, or who owns or can edit an app
- showing a metric, segment or dimension you already have to more groups
- sending anything outside Dipper, including alerts, except with a tool of an
  [outside service](mcp-servers.md) set to **Always allow**
- adding or changing those services, or what their tools may do
- changing a routine

Any other publish of a metric, segment or dimension isn’t on that list, so in
Auto or Approve all one you asked for can run without a second question. That
includes a new one, whose draft can name the groups that see it. Choose
**Manual** when you want to confirm every publish.

A change Dipper made without asking shows a small bolt beside **View activity**. Open
the list to see what ran.

## How far your choice reaches

These settings belong to the conversation you’re in, including when you reopen it
later. They never affect your other chats or anyone else’s. New chats start at
Standard speed. An admin [chooses the AI models](workspace-settings.md#choose-ai-models-and-enter-keys)
and can set a different thinking level for the regular and the fast one. Both
default to high.

Deeper thinking can use more of your workspace’s monthly AI allowance, and
faster replies can use more of a Codex allowance. Neither setting raises a
[spending limit](workspace-settings.md#set-spending-limits).

## Good to know

- **There’s no thinking level control.** The current model offers only one
  level. Choosing a level never switches models.
- **Deeper answers aren’t better.** Thinking longer doesn’t fix a vague
  question. Name the metric, the period and the comparison you want.
- **Ultrafast isn’t offered or doesn’t speed things up.** Your Codex plan may
  not support it. Replies then come at Standard speed.
