---
name: review-a-deck
description: "Run a full quality review on an existing slide deck: narrative flow, chart-to-claim alignment, typos and copy polish, visual layout QA, and governed number verification. Use before presenting or sharing a deck."
---

Run this review on any slide deck before it goes to leadership, clients, or investors. Check all
four dimensions in order and propose concrete edits. An edit to a deck is saved at once, and
everyone who can open it sees it: when the person asked only for a review, list the edits and let
them choose. Only when `app.get` returns `draft` does the deck still have one from before decks
saved live: read that with `draft: true`, and publish or discard it only when the person asks.

## 1. Visual & layout QA (automated + by eye)

- Call `app.check` on the deck first, and read `slides`.
- Fix every **error** (out-of-bounds elements, missing datasets, broken `{{dataset.field}}`
  inline metric tokens, missing images) and every **warning** (overflowing text boxes,
  unintended element overlaps, text smaller than 14px, low contrast).
- Look at each slide with `view.screenshot` and its `slide` id.
- Check whitespace, alignment, and hierarchy across slides: no slide should look cramped or
  inconsistent with the rest of the deck.

- Read `app.slides.comments.list`. After a change that answers a thread, reply with
  `app.slides.comments.reply`, saying in a sentence what changed, with `changedElementIds`.
  Run each reply on its own: one that @mentions nobody needs no permission.
  If you didn't make the change, say why. Leave resolving the thread to the person.

## 2. Data & number validation

- Verify every chart, KPI, table, and `{{dataset.field}}` token binds to the right governed
  dataset and matches the period stated on the cover slide.
- Flag any hard-coded numbers in prose that contradict a chart or table on the same slide,
  and replace them with inline metric tokens where appropriate.
- Ask whether an approved deck should keep today's numbers. If so, tell the person to choose
  **View → Freeze numbers** on the deck's page.

## 3. Narrative & chart-to-claim alignment

- **Title-only story test:** read every visible slide title in sequence. Flag any slide whose
  title is a vague label ("Metrics") instead of a takeaway, or where the story jumps abruptly.
- **Evidence check:** verify each slide's chart or table actually proves the claim in its
  headline. Flag mismatched axes, misleading scales, or slides trying to make two unrelated
  points at once.

## 4. Copy, typos & speaker notes

- Fix spelling, grammar, punctuation, inconsistent casing, and inconsistent number formatting
  (`$1.42M` vs `$1,420k`).
- Tighten wordy paragraphs into scannable bullets (aim for 3 bullets max per card, under 15
  words each).
- Check that every content slide has concise speaker notes covering the transition to the
  next slide.
