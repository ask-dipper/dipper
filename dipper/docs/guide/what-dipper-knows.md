---
title: See and fix what Dipper knows
for: everyone
commands: [context.always, context.search, context.get, context.history, context.changes, memory.list, memory.edit, memory.forget, memory.undo, memory.block.remove, discovery.consent.get, discovery.consent.set, discovery.suggestions, discovery.dismiss]
---

# See and fix what Dipper knows

Dipper reads what people here wrote down when it answers questions and builds things.
**What Dipper knows** shows it all in one place, so you can fix what’s wrong.

**Who can do this:** Anyone. You see only what you have access to, and your
preferences are yours alone. Notes and preferences need [sign-in](sign-in.md).

## Look something up

1. Choose your picture at the top right, then **What Dipper knows**.
2. Try a few words, such as “spring drop”. Dipper finds those words together in a
   title, another name, a topic or the entry itself. Try a shorter phrase if you
   don’t see what you expected. **Show more** keeps the same search.
3. Look under a topic, such as **Spring collection**. A group can hold the launch
   date, a note about the delay and the meaning of a word the team uses. You can
   also narrow the list to one kind of entry.
4. Open a title to see the full entry, who wrote it and when Dipper reads it.
   **What changed** lets you compare versions and open an earlier one. If you
   came here from **View activity** in chat, check which version the answer used.

Dipper follows **Instructions** for the work they apply to. It normally looks up
[notes](notes.md) and [events](events.md) when it needs them. On a launch, open **Notes about this event** for what people
have said about it. A change of date alone doesn’t tell you why it moved.

A definition can be a note, too. For example, give “Sell-through” the alias “ST%” and explain how your team counts it. Dipper can use that note to explain the name even before there’s a [metric](metrics.md). Adding a metric later leaves the note alone.

## Choose what Dipper always reads

Open **In every answer** to see the documents Dipper starts with and roughly
how many tokens they use together. A long note takes up that space even when
the conversation is about something else. Private preferences and instructions
aren’t part of this count.

An admin can preview another person’s list. The preview leaves out anything
the admin can’t read. When adding or revising a note, make two choices:

1. **Who can read it.** For example, leave a note about how you count weeks
   open to everyone who can see what it’s about. To keep a note private to a
   team, choose that group here. Include yourself so you can still edit it.
2. **When Dipper reads it.** Include the week convention in every answer for
   Finance. Other teams can still find it by searching. Choose on demand to
   stop including it automatically without deleting it.

You can also ask in chat: “Keep a note that our weeks end on Saturdays.
Everyone can look it up, but always read it for Finance.” Check the title,
words and both choices before publishing. Ask in chat to do the same for an event. Shared conversations start only with documents for everyone.

## Fix or add something

- **Your own note:** choose **Correct** and change the words.
- **Someone else’s note:** choose **Correct** and write what’s right. Your correction
  shows beside their note. Their words stay.
- **Anything else:** use **Correct in chat** if you can change the entry.
  Finish the message and send it. Editors can change events and instructions
  for apps they can edit. Only admins can change what Dipper always reads.
- **Something new:** choose **Tell Dipper in chat** and describe what you want it
  to know, or **Add a note** to write a titled note yourself. To see your private
  drafts, choose **Notes**. Saving a draft leaves it private until you share it.

**Remove** takes a note or event out of what Dipper uses. You can remove your own
notes, admins any note they can read, and editors events. Only an admin can remove something Dipper always reads.

## See or change what Dipper remembers about you

Tell Dipper a lasting preference in a private chat, for example, “For weekly
reports, I always compare with the same week last year.” A small **Remembered for you** line under its reply says so. Open
the line to change what it saved or undo it.

To see everything, open **What Dipper knows** and choose **About you**. You can edit
or forget each one. Dipper won’t pick up something you had it forget unless you ask.
To stop it altogether, turn off the switch beside **What you prefer**. Dipper then
saves nothing new and doesn’t use what it had.

Nobody else can see this page, admins included. Dipper doesn’t use or save your
preferences in a chat you share.

## Have Dipper do work you repeat

Turn on **Work you repeat** under **About you**, or say yes when a new chat asks.
Dipper looks at the work you do from then on in the app and your private chats.
It checks which commands you ran and what they were about. It skips shared
chats and scheduled runs. This switch doesn’t let it read your messages.

Look in your [Inbox](inbox.md#review-a-suggestion) for the suggestion. You
decide whether to follow it up. Turn the switch off to withdraw suggestions.

## If you’re a developer or an admin

Narrow the list by what an entry is about, who wrote it, where it came from,
when Dipper uses it or when it was written. **Changes** shows what’s different
across entries. For example, you can see who moved the launch from March 8
to March 10, open the previous version and follow a note about the delay.
You see only entries you can open today.

## Troubleshooting

- **Dipper can’t keep notes or preferences here yet.** The workspace is from before they
  existed. An admin opens **What Dipper knows** once and chooses **Turn on**.
- **Notes aren’t shown.** The page says why. Usually an admin still has to
  [set up sign-in](sign-in.md).
- **Something you know exists isn’t there.** Clear the filters and try another name.
  If a source couldn’t be read, try again later. You may also have lost access.
