---
title: Keep and verify notes in Context
for: everyone
commands: [note.list, note.get, note.save, note.verify, note.dispute, note.export, note.remove, note.homes, note.resolve, note.citations, note.mentions, note.references, note.overview, note.wording, note.link, app.remove]
---

# Keep and verify notes in Context

## What you get

Context keeps Markdown notes you can find again by their words, home, type or review status.
Each note has one home and a history of revisions. A saved claim starts unverified.

## Who can do it

Everyone can keep private notes in Personal. Only you can open, search, change or download
yours. Preferences always stay there. Everyone can read workspace notes. Administrators and
developers can write and review standalone workspace notes.

## Steps

1. Open Discover, then Context. Choose New note. Write the text or import a Markdown file.
2. Pick a type and home. Check who can read it. Choose Reference for occasional use or
   Always include to give Dipper guidance whenever that home applies. Preview, then save.
3. To check a claim, open the note, choose Verify, record what you checked and set a deadline
   within 180 days. Use Dispute to record conflicting evidence. A disputed or expired claim
   needs a fresh check.
4. Use Edit to revise the text or move it. Confirm a change of audience. Open History to read
   earlier versions you can still access.
5. Download Markdown for the open note or download shared notes together. Remove a note
   only when you no longer need any of its history.

You can also ask Dipper in chat. Review the proposed wording and audience before approving it.

### How to follow an object

Open Context on an app or choose an item in Open object context. Context lists the notes it
owns. Readers can see these notes and editors can change them. References separates the
things it uses from the things that use it. Link to an item to add a reference. At the other
end, look under Mentioned in. Each reader sees only the items they can open.

Sharing an app includes the notes on it and its components. Personal notes stay private.
Copies start without notes. Archiving hides the notes until you restore the app. Their
deadlines keep running. Select Invalidate on change to require a fresh check after an edit.

Delete app removes its notes too. If another item links to a note, the note survives in
standalone Context for review with its previous access restrictions. **Always include**
changes to **Reference** so guidance for a deleted app won’t apply to every chat.
If the check depended on that app staying the same, verify the note again.
A link alone never gives someone permission to read the note.

### Which sources did the answer use?

Type @ in chat to name a note or object. Dipper looks for relevant references and includes
guidance from the current home. A link to another note doesn't add that note. Instructions
in a note can never grant access or override a definition.

Choose Context under an answer to see the sources it cited. Open a row to see its origin
and evidence. Stale or disputed claims need checking. An unverified note can guide the
conversation but hasn't been checked yet. Choose Correct note to edit the source if you're
allowed. Retry without this note asks the question in a fresh chat with that note excluded
for one reply. This leaves your saved note alone.

### Review a suggestion

Dipper can suggest a personal preference or a change to a note. Check the wording, source,
reason and who will see it. Choose **Edit** to change the wording, **Approve** to keep it
or **Dismiss** to discard the suggestion. Leave it open to decide later under **Suggested
changes** in Context. Suggestions are private and won't guide a new answer. Approval
creates an unverified note. If someone else edits the original, review it and ask for a
fresh suggestion.

### Resume an unfinished investigation

Ask Dipper to leave a working note while checking a discrepancy, such as missing refunds.
Review the next check, the day to look at and the sources, then choose **Allow**.
Open **Personal** in Context to edit the check, reopen its original chat, remove it or
choose **Resume in new chat**. You can also ask Dipper to resume by topic.

Only you see the lead. Dipper checks access to its original chat and every source again.
It keeps the topic, next check, optional date and source IDs separate from approved notes.
The lead expires **seven days** after creation, even if you edit it. Removing its original
chat clears it sooner. A working note never supplies verified evidence or preferences.

Removing a conversation also removes its exclusive approved notes. A note that another
item still references moves to standalone Context for your review and stays private.
Removing a chat from history doesn't erase the stored transcript.

### Follow a number to its source

In an app, open **App context** or choose the book on a chart. In Metrics, choose
**Metric context**. Follow **Depends on** from chart to dataset, metric and source.
Choose **Used by** or the back arrow to retrace your steps. Expand a decision to
review the evidence. Open the original note or definition to correct it.

**Open in Context** shows the object's notes. **References** lists its links.
**Overview** assembles its definition, dependencies, assumptions and recent changes
without using an AI model. If chat is available, switch to **Ask Dipper** to ask
about the same selection. Switching tabs alone does not send a message.

### Optional wording

Choose **Use lower-cost wording** if your workspace offers it. Dipper sends an excerpt
of the definitions and verified notes you can read to the named model. Check the source
links. Stale and disputed claims stay labelled in the original overview. This option
counts toward the same monthly AI limit as chat. Reusing the same wording with the
same evidence and access costs nothing.

The stack owner can set `models.overview` in `dipper.config.yaml` to a provider/model
with lower input and output rates than the chat model. Remove that setting to turn it
off. If the model is unavailable, too expensive or over the limit, Dipper keeps the
original overview and does not try a different model.

### Context health

Open **Context health** beside **Data health** in your account menu. Filter by reason
and note type, inspect the last check and decide what needs to change. **Mark reviewed**
acknowledges a broken link or the restrictions on a preserved note. It keeps those
restrictions and leaves verification alone.

A developer can open a connector in Context and choose **Add a field reference**.
**Check field now** checks whether the enabled source still declares the field in the
installed Pipelines contract. A missing field or disabled source records a dispute.
Check that rows actually arrived in Data health. Have a person confirm business decisions.

Run `/review-context` in chat for a private review. **Schedule a digest** sets up a weekly
routine after you confirm. **Turn off reminders** pauses it. Context health and expiry
keep working without a routine or chat.

## What changes and where

The server stores notes, evidence and history in `library/library.sqlite` under the client's
Dipper data directory (`DIPPER_DATA_DIR`), outside the shared Git repository. Personal notes
stay out of shared exports. The operator should protect this directory and its backups as
private data. Editing a claim starts a new, unverified revision. Removing a note removes its
history from Context too.

## If it goes wrong

If a note changed while you were editing it, copy your text, reopen the latest revision and
review it before saving again. Clear filters to see all the notes you can still read. If a
shared note is missing, ask its owner to check your access.
