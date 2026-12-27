---
title: Choose when Dipper asks for approval
for: everyone
commands: [conversation.options, conversation.set]
---

# Choose when Dipper asks for approval

Choose when Dipper should check with you before making a change. Your choice
stays with the conversation when you reopen it.

**Who can do this:** Anyone can choose a mode for their own conversation when an admin has added
[a key for Jev](workspace-settings.md#choose-ai-models-and-enter-keys).

## Choose when Dipper asks before a change

With Jev configured, new conversations start in **Auto**. Use the shield at
the top of the conversation to switch modes, even before your first message.

- **Manual** asks before each change that takes effect straight away.
- **Auto** lets Dipper make an eligible change when you’ve already asked for
  it. Dipper sends your recent messages and the proposed change to Jev,
  TypeSafe’s decision model. If Jev is unsure, Dipper asks you first.
  A request worded as a question counts, such as “can we publish Weekly sales?”

Without Jev, every chat uses **Manual** and the shield menu is hidden.
A chat saved in Auto returns to Auto when Jev becomes available again.

Once you [invite someone into a chat](ask-a-question.md#ask-together), it stays in
**Manual**, even after everyone else leaves.

In every mode, Dipper still asks before:

- deleting data in the warehouse
- changing who can sign in, their roles or groups, tokens, or source keys
- changing the workspace’s AI models or spending limits
- changing who can see an app or a cube, or who owns or can edit an app
- sending anything outside Dipper, including alerts, except with a tool of an
  [outside service](mcp-servers.md) set to **Always allow**
- adding or changing those services, or what their tools may do
- changing a routine
- publishing a [note](notes.md)
- starting your Home over

Publishing a metric, segment or dimension isn’t on that list. Its draft can
name the groups that see it, so in Auto a publish you asked for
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
