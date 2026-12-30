---
title: Write down what you learned in a note
for: everyone
commands: [note.create, note.revise, note.publish, note.supersede, note.withdraw, note.erase, note.get, note.list, note.history, context.search, context.get, context.history, subject.initialize]
---

# Write down what you learned in a note

A number rarely explains itself. A **note** keeps what someone saw or decided, and
why, attached to the app, event, metric or source it’s about. When a colleague asks about
that dashboard next spring, the reason is still there with your name on it.

**Who can do this:** Anyone can write and publish notes. Your workspace needs
[sign-in](sign-in.md), since each note belongs to a real person.

## Write and publish a note

When you tell Dipper in a private chat why something happened or what you decided, it may offer
to keep that as a note. Check the title and words and choose **Allow** to save it, or
**Don’t allow**. It offers once in a chat at most.

To write one yourself, open **What Dipper knows** from your picture at the top right
and choose **Add a note**. Pick the app it’s about, or leave it about the whole
company. Give it a title, such as “Why the launch moved”. Put “Spring collection”
under **Topics** to group it with the launch. Add “Spring drop” under **Also called**
so a colleague can find it by that name. Neither field changes who can read it.

To attach a note to the launch itself, open the event, then **Notes about this event**
and **Add a note about this event**. Only people who can see the event can read it.

You can also write one in a private chat:

1. Open **Ask** and say what to record and what it’s about:

   > Write a note on the Weekly sales app: we keep it small because our CEO reads it
   > on her phone.

   If you don’t say what it’s about, the note is about the whole workspace. That
   can’t change later, so write a new note if you picked the wrong thing. You can
   also say which days it covers.
2. Dipper saves a draft that only you can read. Ask for changes until it’s right.
3. Ask Dipper to publish it. Dipper shows the exact title and text and asks first. The
   workspace then keeps the note, even if you leave.

If you share the chat before approving, the preview closes and the draft stays private.
Open **What Dipper knows** or start a private chat to finish it. People you invite
can still read what you already said in the chat.

To change a published note, ask Dipper to revise it. The published text stays until
you publish the new one, and the earlier versions stay in its history. Only the
author can change a note’s words, except that an admin can revise a note that Dipper always reads. The new version names the admin as its author.

## Correct a published note

You can correct any published note you can read, even one someone else wrote.
Ask in chat, for example:

> Write a correction to yesterday’s delivery note. The delay was one day, not two.

Dipper starts a separate private draft about exactly the same things. Check the
original author, date and excerpt before you publish. Your own note says **Your note**.
Dipper may mask another author’s email address. If someone has since
published a newer version, Dipper says so. Your correction still points to the
version you chose. To correct a different version, start another draft.

When you publish, readers of that version see who corrected it (with the
same masking), when you published and a link to your correction. The original words stay as written. If the author
publishes a new version, ask for the history to find the earlier correction.
Each version shows the 20 most recent corrections you can read. If there are
more, ask Dipper to list the notes about the same things. You can also
correct a correction. Linking evidence that disagrees with a note doesn’t mark it
as corrected.

The chat opens while Dipper checks the preview. You can choose **Don’t allow**
while it checks. If the preview can’t load, choose **Try again**. This only checks the preview;
choose **Allow** separately to publish. If a link is missing during an outage,
ask again later.

## Replace an outdated note

When a newer note takes the place of an old one, say so:

> Mark my old note about returns as replaced by the one I published today.

You can do this for your own notes. Editors, developers and admins can do it for
anyone’s, if they can read both. The newer note must be about the same things as the
old one, or fewer of them, so everyone who reads the old note can read the new one.

Everyone who reads the old note then sees which note replaced it. The old words stay
as written, but nobody can publish a new version of them. You can’t undo this. To fix
only part of a note, write a correction instead.

If you later lose access to the newer note, Dipper shows the old one without the
notice. You may then read an outdated note without knowing it.

## Withdraw a note

When a published note should no longer appear in current answers or note lists, withdraw it:

> Withdraw my note about the March inventory estimate.

Its author or an admin who can read it can withdraw it. The note leaves current answers and
`note.list`, while its permitted history stays readable through `note.history` and earlier
`knownAt` times. Nobody can publish a new version of it, and you can’t undo a withdrawal.

## Erase sensitive text (admins)

If a note contains sensitive text that must be removed from every version and stored work copy,
an admin can erase it from the terminal with `dipper note.erase '{"id":"...","confirm":true}'`.
Dipper erases the title, topics, other names, text, effective days and evidence links across every draft and published
version, leaving a content-free record of the erasure. Previously quoted text in append-only
chat transcripts, backups or outside AI providers may remain.

## Link the evidence

When you write or revise a note, you can ask:

> Link the Weekly sales dashboard as supporting evidence and yesterday’s published
> note about returns as contradicting evidence.

You can link up to 20 things, including apps, metrics, sources, published
versions of notes and something Dipper did, such as a change you approved. Check the links in the preview before publishing. You’ll see
current names, or the author and date for another note. A link
stays with that version of your note. It doesn’t copy the evidence or give anyone
access to it. Readers see only links they can open. Keep private details out of
the words of a more widely read note. Only the people involved and admins see a
link to an approval.

A link to another note points to the version you cited, even if the author later
revises it. If a saved notebook has changed since you cited it, Dipper says so.
Don’t treat today’s notebook as the one you saw then.

A new draft keeps the links you can still open unless you ask to replace or
remove them. If you lose access before publishing, ask for a new draft and
check its links again. If Dipper can’t check all the links in the preview, it
won’t publish. Try again later on the same card. If the links or a change marker
differ from what you reviewed, ask for a fresh preview.

If Dipper can’t check evidence right now, some links may be missing when you read
the note. Try again later. Dipper won’t silently drop those links when you revise
or publish. If you choose to replace the whole list, only the links you give will
be kept.

## Find a note

[What Dipper knows](what-dipper-knows.md) lists every note you can open, with search.

When you ask why something changed, what happened or what was decided, Dipper looks
for notes about it. It says who wrote the ones it uses, if you’re allowed to see contact
details. It doesn’t look for notes when you only want a number. To see what it read, open
**View activity** in the chat. You can always ask:

> What notes do we have about the Weekly sales app?

To see notes beside the events and business terms for the same question, ask:

> Gather what we’ve written about why wholesale orders fell in March.

You get only what you can open. In **View activity**, **What Dipper found**
shows search results. **What Dipper read** links to the version it opened.
Follow **Corrected** to check a correction before relying on the original.

Choose **Notes** to see your drafts. They stay private until you choose
**Share it**. On a draft from before notes had titles, choose **Correct** and
give it a title first. For an earlier version of a published note, open
**What changed**. You can also ask what Dipper knew on a particular day.

## Who can read it

Everyone who has access to **everything** the note is about can read it once it’s
published. If you lose access to one of those things, you can’t open the note
either, even if you wrote it. Being an admin doesn’t change that.

Everyone in a shared chat sees the published notes Dipper used to answer, even
ones they couldn’t open themselves. Work on drafts in a private chat or **What
Dipper knows**. A shared chat or an external AI app can’t open your drafts.
If you share an old chat, people still see what was already in it.

## Notes and events

- An [event](events.md) marks a date on your charts, such as a sale or an outage.
- An admin can [include a note about your company in every answer](what-dipper-knows.md#choose-what-dipper-always-reads).
- A **note** explains one thing. Dipper reads it when it bears on your question.

A [Home note](home.md) is separate. It’s text you place on your own Home, only for you.

## Troubleshooting

- **Dipper says notes need stable IDs.** The workspace was upgraded from an older
  version. An admin opens [What Dipper knows](what-dipper-knows.md) once and chooses
  **Turn on**, or runs `dipper subject.initialize`.
- **Dipper can’t find a note you know exists.** You may have lost access to something
  it’s about. Dipper answers the same way for a note you can’t read and one that
  doesn’t exist.
- **Dipper won’t save placeholders over contact details.** If you can see the email
  addresses and phone numbers, ask Dipper to reread the full note and edit that copy.
  Otherwise, [use the `dipper` command](terminal.md) to edit the full note.
