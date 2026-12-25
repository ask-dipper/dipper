---
title: Choose when Dipper asks for approval
for: everyone
commands: [conversation.options, conversation.set]
---

# Choose when Dipper asks for approval

Choose when Dipper should check with you before making a change. Your choice
stays with the conversation when you reopen it.

**Who can do this:** Anyone using chat can choose an approval mode for their own conversation.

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
- sending anything outside Dipper, including alerts, except with a tool of an
  [outside service](mcp-servers.md) set to **Always allow**
- adding or changing those services, or what their tools may do
- changing a routine

Publishing a metric, segment or dimension isn’t on that list. Its draft can
name the groups that see it, so in Auto or Approve all a publish you asked for
can change that without a second question. Choose **Manual** when you want to
confirm every publish.

A change Dipper made without asking shows a small bolt beside **View activity**. Open
the list to see what ran.

## How Dipper handles complex questions

When your workspace uses model routing, Dipper uses your first message to
choose a model for the conversation. Include the harder parts of your question
up front. For example, ask why refunds doubled in March if you need an
investigation as well as a count.

An admin [chooses the models](workspace-settings.md#choose-ai-models-and-enter-keys)
and their reasoning defaults. Dipper can adjust how much it thinks as it works.
