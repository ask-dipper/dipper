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
  TypeSafe’s decision model. For a publish, that includes a description of what
  the draft changes, so a draft that holds more than you asked for asks first. If Jev is unsure, Dipper asks you first.
  A request worded as a question counts, such as “can we publish Weekly sales?”

Auto keeps going after you allow a change or pick an answer to Dipper’s question:
what you asked for still counts. After you choose **Don’t allow**, Dipper asks
before each change until you write or answer again.

Without Jev, every chat uses **Manual** and the shield menu is hidden.
A chat saved in Auto returns to Auto when Jev becomes available again.

Once you [invite someone into a chat](ask-a-question.md#ask-together), it stays in
**Manual**, even after everyone else leaves.

When you clearly ask Dipper to publish a dbt model, a pipe, a function or a
component, Auto publishes it without showing you a summary of the code first.
Its checks still have to pass. Ask to see the draft first if you want to review it.

Auto covers changes that can be undone. That includes who can see an app or a
cube, people’s roles and groups, and spending limits. It also covers pausing a
routine, taking back a routine’s permission, and forgetting something Dipper
remembers about you, which can’t be undone. Choose **Manual**
when you want to confirm each of these.

In every mode, Dipper still asks before:

- deleting data in the warehouse
- removing a person, group, source, key or outside service
- sending something outside Dipper or to someone, except with a tool of an
  [outside service](mcp-servers.md) set to **Always allow**
- letting an outside service’s tools make changes without asking
- creating, changing, running, resuming or removing a routine
- publishing, replacing or withdrawing a [note](notes.md)
- publishing an app whose checks failed
- publishing a dbt draft, a pipe, a function or a component that someone else
  last changed
- editing or deleting your own skill, or approving someone’s
- starting your Home over
- changing a setting that affects which data is kept

When you ask for several changes at once, Dipper asks about all of them if it’s
unsure about any.

A change Dipper made without asking shows a small bolt beside **View activity**. Open
the list to see what ran.

## How Dipper handles complex questions

When your workspace uses model routing, Dipper uses your first message to
choose a model for the conversation. Include the harder parts of your question
up front. For example, ask why refunds doubled in March if you need an
investigation as well as a count.

An admin [chooses the models](workspace-settings.md#choose-ai-models-and-enter-keys)
and their reasoning defaults. Dipper can adjust how much it thinks as it works.
