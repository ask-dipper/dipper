---
name: build-a-deck
description: Design, build, and visually verify a 16:9 slide deck backed by governed data. Use when someone asks for a presentation, slide deck, monthly review deck, or board update.
---

Use a slide deck (`app.create` with `kind: slides`) when the person wants a presentation
built on governed metrics that they can present full screen or share with leadership. Keep
live operational monitoring as dashboards (`build-a-dashboard`) and formula models as
spreadsheets (`build-a-spreadsheet`).

For the full slide ops and element schema reference, call `docs.get` with `{ "name": "slides" }`.
Pair with `pyramid-principle` for answer-first executive decks, or `review-a-deck` for a full
quality pass before presenting.

A deck has no draft. `app.create` and each `app.edit` save it at once, and everyone who can open
it sees the change, so never ask to publish one. A new deck is private to its owner until the
person shares it: build it fully before offering to share it. To take a change back, use
`version.restore` with the version before it from `version.list`.

## Workflow

1. **Clarify the story first.** Confirm the audience, period, and main decision or takeaway
   in one or two lines.
2. **Pull governed numbers before designing slides.** Discover the exact cubes, metrics,
   and dimensions with `discover` and `metric.list`, then declare the deck's `datasets` and
   shared `inputs` (such as a date range) via `app.edit`. A deck reads published metrics only.
3. **Outline action titles.** Every slide title should state the takeaway ("Paid social
   drove 68% of the October revenue lift"), not just a topic label ("Revenue by channel").
   When a fact isn't in the data or what the person gave you, ask for it, or leave a placeholder
   anyone would notice, such as `[Q4 target: $__M]`. Never make one up. List every placeholder
   and assumption in your reply.
4. **Use the company's look.** A new deck starts in the company's default theme. Call
   `app.slides.brand.get` before the first slide, and `app.slides.layouts` with the deck as
   `app` for the layouts it can use. Prefer its theme's, then the company's, then Dipper's.
   When the company has themes but no `defaultTheme`, apply its theme with `slide.theme.set`,
   passing the theme's id as `themeId`, and ask which one when there are several. Keep the theme's logo and
   fonts, and leave the logo's corner clear.
5. **Build slides on the 1600×900 canvas.** Start each slide from a layout with
   `slide.apply_layout`: a company layout by its id, or a name of Dipper's (`title`,
   `executive_summary`, `big_number`, `chart_takeaway`, `two_column`, `metric_grid`,
   `table_commentary`, `callout`, `section`, `blank`), which
   takes the theme's or company's version when there is one. Then place or adjust typed elements (`text`, `component`,
   `shape`, `image`) freely with `slide.element.add` and `slide.element.update`.
   For a photo on the web, copy it in with `app.slides.images.fetch` and name the id it returns
   as `asset`. Never link to it with `src`: it would be blank in screenshots and downloads.
6. **Keep slides crisp and scannable.** Leave generous margins (at least 72px), keep body
   text at 18–24px, never pack more than one primary chart and three short bullets per
   slide, and write concise speaker notes for each slide.
7. **Fix what the check finds.** Each edit returns the deck's problems as `slides`; or call
   `app.check`. Fix every error (out of bounds, missing dataset/image)
   and warning (text overflow, element overlap, small text, low contrast).
8. **Look at every slide.** The check can't judge balance or a chart's shape, so call
   `view.screenshot` with a `slide` id, and fix what looks cramped, empty or uneven before
   giving the person the link.
