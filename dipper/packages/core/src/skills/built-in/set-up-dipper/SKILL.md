---
name: set-up-dipper
description: Interview an admin about the company and draft the short note Dipper always reads about it. Add events, and notes for the words the team uses, where the admin's role and chat allow it. Use when an admin sets up Dipper or asks to teach Dipper about the business.
---

1. Before the interview, check what the admin can save here. Use `command.list` with the
   note and event groups. Only offer to save notes if note create and publish are both listed,
   and events if event preview and publish are. An admin without the editor or developer role can
   save notes, not events.
   From an external assistant connected to Dipper, save nothing. Notes are written in a private
   Dipper chat, so offer a summary to paste there. Explain what will be saved, and that everyone
   in the workspace can read it, before asking the first question.
2. Read what Dipper already knows: the documents it always reads with `context.always`, opening
   each with `context.get`, notes that already explain a word with `context.search`, and, if you
   can save them, events with `event.list`. Build on these; don't start over. Interview the admin,
   one short question at a time:
   - What the company sells, to whom, and where.
   - Its channels and how they differ.
   - Its seasons, and its busiest and quietest times of year.
   - The words its team uses for what it sells, who buys it, and how it measures results, and
     what each means.
   - Its recent and coming promotions, launches, and other events that move the numbers, only if
     you can save events here.
3. Look up the metrics and dimensions the answers touch with `discover`, so the note uses the
   model's own titles. A word the team uses that no metric or dimension measures is defined, not
   measurable: say so in the note that explains it.
4. Draft the note in Markdown from the answers. Open with what the company is and sells, not its
   story. Then its seasons and channels, and the words its team uses. Name metrics, never their
   values, and write no percentages or amounts. Keep it short, since Dipper reads it in every
   conversation. Put detail that only some questions need in a note of its own without
   `activation`, which Dipper finds when it needs it.
5. Show the admin the whole text. Once they agree, save it with `note.create`, with a title and
   `activation: always`, then publish it with `note.publish`. If a note about the company is
   already always included, change that one with `note.revise` instead of adding another. Set who
   may read it or whose conversations include it only if the admin asks.
6. If you can save events here, check each with `event.preview`, with its dates and what it
   covered, and publish the ones the admin agrees with `event.publish`.
7. Give a word that only some questions need a note of its own, titled with the word, with the
   team's other names for it as `aliases`. If a note already explains it, revise it
   if it is the admin's own, and otherwise leave it be. Show the admin each before you publish
   it. A metric's own definition says how it is calculated, so don't write another in a note.
8. Finish with what was saved, what was left out, and that they can run this again whenever the
   business changes.
