---
name: build-a-deck
description: Design, draft, and visually verify a 16:9 slide deck backed by governed data. Use when someone asks for a presentation, slide deck, monthly review deck, or board update.
---

Use a slide deck (`app.create` with `kind: slides`) when the person wants a presentation
built on governed metrics that they can present full screen or share with leadership. Keep
live operational monitoring as dashboards (`build-a-dashboard`) and formula models as
spreadsheets (`build-a-spreadsheet`).

For the full slide ops and element schema reference, call `docs.get` with `{ "name": "slides" }`.
Pair with `pyramid-principle` for answer-first executive decks, or `review-a-deck` for a full
quality pass before presenting.

## Workflow

1. **Clarify the story first.** Confirm the audience, period, and main decision or takeaway
   in one or two lines.
2. **Pull governed numbers before designing slides.** Discover the exact cubes, metrics,
   and dimensions with `discover` and `metric.list`, then declare the deck's `datasets` and
   shared `inputs` (such as a date range) via `app.edit`.
3. **Outline action titles.** Every slide title should state the takeaway ("Paid social
   drove 68% of the October revenue lift"), not just a topic label ("Revenue by channel").
4. **Build slides on the 1600×900 canvas.** Start from built-in layouts (`title`,
   `executive_summary`, `big_number`, `chart_takeaway`, `two_column`, `metric_grid`,
   `table_commentary`, `callout`, `section`, `blank`) using `slide.add` or
   `slide.apply_layout`, then place or adjust typed elements (`text`, `component`,
   `shape`, `image`) freely with `slide.element.add` and `slide.element.update`.
   For a photo on the web, copy it in with `app.slides.images.fetch` and name the id it returns
   as `asset`. Never link to it with `src`: it would be blank in screenshots and downloads.
5. **Keep slides crisp and scannable.** Leave generous margins (at least 72px), keep body
   text at 18–24px, never pack more than one primary chart and three short bullets per
   slide, and write concise speaker notes for each slide.
6. **Fix what the check finds.** Each draft edit returns the deck's problems as `slides`; or
   call `app.check` with `draft: true`. Fix every error (out of bounds, missing dataset/image)
   and warning (text overflow, element overlap, small text, low contrast) before presenting
   the draft link to the person.
