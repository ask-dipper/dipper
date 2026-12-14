---
title: Review Context health
for: everyone
commands: [note.health, note.review, note.fields, note.check, note.verify, note.dispute, skill.get, routine.create, routine.pause]
---

# Review Context health

Notes go out of date. The pricing rule someone verified in January may not hold
in June, and the dashboard a note links to may have been deleted. Context health
lists the [notes](context.md) that need another look, so stale advice doesn’t
keep shaping answers.

**Who can do this:** Anyone can review the notes they have access to. One check is for developers:
confirming that a field a note mentions still exists in a connected tool.

## Review the list

1. Open your account menu and choose **Context health** (right below **Data
   health**).
2. Work through the list. Each entry tells you why it’s flagged: the review date
   passed, someone disputed the claim, or a link is broken. Filter by reason or
   note type if the list is long.
3. Fix what you can:

   - **An overdue or disputed claim:** check when it was last verified, confirm
     it against current data and [verify the note](context.md).
   - **A broken link:** update the note, or choose **Mark reviewed** to
     acknowledge that the linked item is gone.

4. Prefer to work through the list conversationally? Type `/review-context` in
   chat. To get a weekly reminder, choose **Schedule a digest** and confirm the
   [routine](routines.md) Dipper proposes.

## What reviewing and reminders do

**Mark reviewed** only clears the entry from your list. It doesn’t verify the
note or change who can read it.

**Turn off reminders** pauses the weekly routine. Notes still expire on their
review dates and still appear here, whether or not you have a reminder.

## Troubleshooting

- **A note refers to a field that may be gone.** A developer can open the
  connector in Context, choose **Add a field reference**, then **Check field
  now**. Dipper checks whether the source still offers that field. If it
  doesn’t, or the source is turned off, the note is marked disputed.
- **The field exists but the numbers look wrong.** This check doesn’t tell you
  whether rows arrived. Look at [Data health](runs-and-the-queue.md) for that.
- **You’re not sure a claim is still right.** Dipper can check links and fields.
  A business decision, such as how you define a returning customer, needs
  a person to confirm it.
