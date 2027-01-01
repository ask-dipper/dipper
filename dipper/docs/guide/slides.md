---
title: Build a slide deck
for: everyone
commands: [app.create, app.edit, app.check, app.publish]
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

## 2. Edit the draft

Datasets and slides go in the same `app.edit` batch. Add Cube datasets with `dataset.add`, just like on a dashboard:

```json
{
  "command": "app.edit",
  "input": {
    "app": "october-review",
    "ops": [
      {
        "op": "dataset.add",
        "name": "headline",
        "dataset": { "measures": ["orders.net_revenue"] }
      },
      {
        "op": "slide.add",
        "slide": { "id": "s2", "title": "Revenue grew in October", "elements": [] }
      },
      { "op": "slide.apply_layout", "id": "s2", "layout": "blank" },
      {
        "op": "slide.element.add",
        "slide": "s2",
        "element": {
          "id": "takeaway",
          "kind": "text",
          "role": "title",
          "at": { "x": 88, "y": 94, "w": 1424, "h": 84, "z": 2 },
          "content": "October review"
        }
      },
      {
        "op": "slide.element.update",
        "slide": "s2",
        "id": "takeaway",
        "set": { "content": "Net revenue hit {{headline.orders.net_revenue}}" }
      },
      { "op": "slide.update", "id": "s2", "set": { "notes": "Pause here for questions." } }
    ]
  }
}
```

- **Slides:** `slide.add` takes the whole slide, with its `elements`, and can take `at` for its position. `slide.update` changes what `set` names: `title`, `notes`, `hidden` or `background`. `slide.reorder` takes every slide ID in `order`, and `slide.remove` takes an `id`.
- **Layouts:** `slide.apply_layout` replaces everything on a slide with a layout's starting elements, so use it before you place your own. The built-in layouts are `title`, `section`, `executive_summary`, `big_number`, `chart_takeaway`, `two_column`, `metric_grid`, `table_commentary`, `callout` and `blank`.
- **Elements:** `slide.element.add`, `slide.element.update` and `slide.element.remove` name the slide in `slide`. The last two name the element in `id`.
- **Style:** `slide.theme.set` sets the whole deck's colors (`background`, `surface`, `ink`, `muted`, `accent`), fonts (`titleFont`, `bodyFont`, `numberFont`), `footer` and `showSlideNumbers`.

Every element has an `id`, a `kind` and a place on the canvas, `at: { x, y, w, h, z }`:

| Kind | What it takes |
|---|---|
| `text` | `content`, `role` (`eyebrow`, `title`, `subtitle`, `heading`, `body`, `callout`, `footnote`), `fontSize`, `bold`, `italic`, `align`, `color`, `background` |
| `chart` | `chartType` (`line`, `bar`, `stacked_bar`, `area`, `scatter`), `dataset`, `x`, `y` (a list of columns), `series`, `title`, `subtitle`, `showLegend` |
| `number` | `label`, `dataset` and `measure`, or a fixed `value`; `delta`, `better` (`higher`, `lower`), `positive`, `footnote` |
| `table` | `dataset`, `columns`, `maxRows`, `highlightRow`, `title` |
| `shape` | `shape` (`rect`, `rounded`, `pill`, `divider`, `line`, `arrow`), `fill`, `stroke`, `label` |
| `image` | `src` (an HTTPS address), `alt`, `fit` (`contain`, `cover`) |

Name a column as the dataset returns it, with its cube: `orders.net_revenue`, not `net_revenue`. To put a live number in a sentence, write the dataset and then the column in `content`, as in `{{headline.orders.net_revenue}}`. It reads the first row.

## 3. Check it before sharing

Run `app.check` on the draft. `slides` lists what looks wrong:

```json
{ "command": "app.check", "input": { "app": "october-review", "draft": true } }
```

Fix every error, such as a box outside the slide or a dataset that doesn't exist, and every warning, such as text that overflows, overlaps or is hard to read. The check doesn't look inside a dataset, so open the draft to see that each number shows. When the person is ready, publish with `app.publish`.

## What people do on the deck's page

These are done on the page, not in chat, so tell the person where to find them:

- **Export:** choose **Share**, then **PowerPoint (.pptx)**, **PDF (16:9 deck)** or **PNG (current slide)**.
- **Freeze the numbers:** choose **View → Freeze numbers**, then publish. The deck keeps the numbers it showed at that moment until someone chooses **Unfreeze numbers**. Everyone who can open the deck sees them, so don't freeze numbers that only some people may see.
- **Bring in a PowerPoint file:** open **Brand and layouts → Import .pptx** and pick the file. **Apply brand & save layouts** keeps its colors, fonts and layouts for later decks. The button to import its slides replaces the deck's slides with the file's. The file's charts, tables and images don't last past a reload yet, so connect them to your own data or add them again.
