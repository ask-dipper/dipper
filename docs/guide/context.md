---
title: Keep and verify notes in Context
for: everyone
commands: [note.list, note.get, note.save, note.verify, note.dispute, note.export, note.remove, note.homes, note.references, note.link, suggestion.propose, suggestion.list, suggestion.get, suggestion.approve, suggestion.dismiss, app.remove]
---

# Keep and verify notes in Context

Numbers need explaining. “March revenue includes the wholesale order we
invoiced late.” “We count a customer as returning after their second order.”
Context is where your team writes these things down so the next person, and
Dipper itself, can find them.

A **note** can sit on the dashboard it explains or stand on its own. You can
also keep personal notes, such as “always show me revenue in GBP,” that only you
and your chats see.

Writing a note doesn’t make it true. Each note shows whether someone has
**verified** it and when it’s due for another look.

**Who can do this:** Your **Personal** notes are yours alone. Everyone can read workspace notes.
Editors can change the notes on an app they can edit. Admins and developers
write and review workspace notes that stand on their own.

## Write and verify a note

1. Open **Context** from your account menu and choose **New note**. Write
   the note or import a Markdown file.
2. Choose its **type** — such as *Observation*, *Decision*, *Convention*,
   *Preference*, *Reference*, *Instruction*, *Checklist* or *Note* — and its
   **home**, the place it belongs (a single dashboard, the whole workspace, or
   **Personal** for just you). Check who’ll be able to read it.
3. Decide how Dipper uses it. **Reference** (shown as **When relevant** once
   saved) means Dipper pulls it in when the topic comes up. **Always include**
   means Dipper follows it every time that home applies, so save it for firm
   rules. Preview the note, then save it.
4. Verify it. Open the note and choose **Verify**, record what you checked and
   set a review date within the next 180 days. If you find evidence against
   a note, choose **Dispute** instead. A disputed or overdue note needs
   a fresh check before anyone should rely on it.
5. To revise a note or move it, choose **Edit**. Dipper asks you to confirm if
   the change alters who can read it. **History** keeps the earlier versions.

You can also just ask in chat: “Save a note on the Weekly sales app that March
includes the late wholesale order.” Dipper shows the wording and who’ll see it
before it saves anything.

## Find the notes on a dashboard

Open **Context** on an app to read its notes. **References** shows what the app
uses and what uses it. When a note links to another item, that item lists the
link under **Mentioned in**. You see only the items you’re allowed to open.

To trace one number instead, [follow it to its source](sources.md).

## What happens to notes when an app changes

- **Sharing** an app shares the notes on it. Personal notes stay private.
- **Copying** an app doesn’t copy its notes.
- **Archiving** hides the notes until you restore the app. Review dates keep
  running in the meantime.
- **Deleting** an app deletes its notes. The exception is a note something else
  links to. That note moves to standalone Context, keeps its access limits and
  switches from **Always include** to **Reference**, so advice about a deleted
  dashboard doesn’t leak into every chat.

If a note is only true while the dashboard stays as it is, select **Invalidate
on change**. Any edit to the app then sends the note back for a fresh check.

## Review a suggestion

Sometimes Dipper notices something worth keeping, such as a preference you
keep repeating, and suggests a note. Nothing is saved until you decide. Read
the wording, where it came from and who’d see it. Then choose **Approve**,
**Edit** to change the wording first, or **Dismiss**.

To decide later, leave it. It waits under **Suggested changes** in Context,
visible only to you. An approved suggestion becomes an ordinary unverified note.

## Related tasks

- [Resume an unfinished investigation](working-notes.md) with a private note
  that expires after seven days.
- [Review Context health](context-health.md) to find notes that are overdue,
  disputed or pointing at something that no longer exists.

## Editing, removing and exporting notes

Editing a note’s claim creates a new version, and that new version starts
unverified until someone checks it again. Removing a note deletes its history
too, so remove one only when nobody needs the record. You can download any note
as Markdown first. Personal notes stay private and are never included when
shared notes are exported together.

## Troubleshooting

- **Someone changed the note while you were editing.** Copy your text, reopen
  the note to get the latest version, and add your change to that.
- **You can’t find a note.** Clear the filters. If it’s a shared note and still
  missing, ask its owner whether your access changed.
- **Dipper ignores a note.** Check that it’s set to **Always include** and that
  its home matches what you’re asking about.
