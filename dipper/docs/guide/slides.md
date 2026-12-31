---
title: Build a slide deck
for: everyone
commands: [app.create, app.edit, app.slides.check, app.publish, export.app]
---

# Build a slide deck

A slide deck is a presentation whose numbers come from your company's data, so the same
deck can be used again next month. Ask Dipper in chat for the deck you want. Then change it
slide by slide, present it full screen, or export it.

**Who can do this:** Editors and developers can build a deck. Anyone who can see it can present it.

The rest of this page is the reference Dipper follows when it builds one. The deck's `app.yaml` holds `datasets`, optional `inputs`, and a `slides` object on a fixed `1600 × 900` (16:9) logical coordinate canvas.

## 1. Create the draft

```json
{ "command": "app.create", "input": { "app": "october-review", "title": "October business review", "slides": true } }
```

This creates a private draft with one starter title slide and returns a link to preview it in Dipper.

## 2. Declare governed datasets & inputs

Add Cube datasets with `dataset.add` (and optional `input.add` for a shared date range or segment filter) in `app.edit`, just like a dashboard.

## 3. Edit slides through `app.edit` ops

All slide ops work in the same `app.edit` batch as dataset ops:

- **`slide.add`**: `{ "op": "slide.add", "id": "s2", "layout": "metric_grid", "title": "Executive summary" }`
  - Built-in layouts: `title`, `executive_summary`, `big_number`, `chart_takeaway`, `two_column`, `metric_grid`, `table_commentary`, `callout`, `section`, `blank`.
- **`slide.update`**: `{ "op": "slide.update", "id": "s2", "notes": "Speaker notes here", "background": "#faf7f2" }`
- **`slide.reorder`** / **`slide.remove`**: reorder or delete slides by ID.
- **`slide.element.add`**: place any typed element freely on the `1600 × 900` canvas (`at: { x, y, w, h, z }`):
  - `text`: `role` (`eyebrow`, `title`, `subtitle`, `heading`, `body`, `callout`, `footnote`), `content`, `fontSize`, `bold`, `italic`, `align`, `color`.
    - **Inline live metrics:** embed `{{dataset.field}}` inside `content` (for example `"Net revenue hit {{headline.net_revenue}}"`). Tokens update live and snapshot automatically when the deck is frozen.
  - `chart`: `chartType` (`line`, `bar`, `stacked_bar`, `area`), `dataset`, `x`, `y` (array of measure columns), `title`, `showLegend`.
  - `number`: `label`, `dataset`, `measure` (or static `value`), `delta`, `better` (`higher` | `lower`), `positive`, `footnote`.
  - `table`: `dataset`, `columns`, `maxRows`, `highlightRow`, `title`.
  - `shape`: `shape` (`rect`, `rounded`, `pill`, `divider`, `line`, `arrow`), `fill`, `stroke`, `label`.
  - `image`: `asset` (brand asset ID) or `src`, `alt`, `fit` (`contain` | `cover`).
- **`slide.element.update`** / **`slide.element.remove`**: move, resize, restyle, or delete an element by `slideId` and `elementId`.
- **`slide.theme.set`**: set deck-level brand colors (`background`, `surface`, `ink`, `muted`, `accent`), typography (`titleFont`, `bodyFont`, `numberFont`), `footer`, and `showSlideNumbers`.
- **`slide.freeze`** / **`slide.unfreeze`**: snapshot current dataset rows for an approved board or investor deck so numbers stay locked until unfrozen.

## 4. Verify before sharing

Always run `app.slides.check` on the draft:

```json
{ "command": "app.slides.check", "input": { "app": "october-review" } }
```

Fix every error (out-of-bounds boxes, missing dataset/image references) and layout warning (text overflow, accidental overlap, small text, low contrast) before sending the draft link. When the person is ready, publish with `app.publish` or export to PowerPoint (`.pptx`), PDF, or PNG via `export.app`.
