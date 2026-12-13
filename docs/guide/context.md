---
title: Keep and verify notes in Context
for: everyone
commands: [note.list, note.get, note.save, note.verify, note.dispute, note.export, note.remove]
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
