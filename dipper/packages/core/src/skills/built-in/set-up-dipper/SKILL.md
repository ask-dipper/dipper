---
name: set-up-dipper
description: Interview an admin about the brand and draft its brand context. Add events and business terms where the admin's role and chat allow it. Use when an admin sets up Dipper for a brand or asks to teach Dipper about the business.
---

1. Before the interview, check what the admin can save here. Use `command.list` with the
   event and term groups. Only offer to save events if both event preview and publish are
   listed, and only offer to save terms if both term preview and publish are listed.
   An admin without the editor or developer role can save brand context, not events or terms.
   From an external assistant connected to Dipper, save only brand context. To save events and
   terms in Dipper chat, the person needs the editor or developer role. If they don't have it,
   offer a summary to share with someone who does. Explain what will be saved before asking the
   first question.
2. Read what Dipper already knows: the brand context with `brand.get`, and, for the parts
   you can save, events with `event.list` and terms with `term.list`. Build on these; don't
   start over. Interview the admin, one short question at a time:
   - What the brand sells, to whom, and where.
   - Its channels and how they differ.
   - Its seasons, and its busiest and quietest times of year.
   - The words its team uses for what it sells, who buys it, and how it measures results, and
     what each means. Ask about standalone business terms only if you can save them here.
   - Its recent and coming promotions, launches, and other events that move the numbers, only if
     you can save events here.
3. Look up the metrics and dimensions the answers touch with `discover`, so the brand context uses
   the model's own titles. A word the team uses that has no data yet is a term.
4. Draft the brand context in Markdown from the answers. Open with what the company is and
   sells, not its story. Then its seasons and channels, and the words its team uses. Name
   metrics, never their values, and write no percentages or amounts. Show the admin the whole text, then publish it with
   `brand.publish` with the title and full text once they agree.
5. If you can save events here, check each with `event.preview`, with its dates and what it
   covered, and publish the ones the admin agrees with `event.publish`.
6. If you can save terms here, check each with `term.preview`, and publish the ones the admin
   agrees with `term.publish`. Never skip the check to get around a missing command.
7. Finish with what was saved, what was left out, and that they can run this again whenever the
   business changes.
