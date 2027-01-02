---
title: Build a slide deck
for: everyone
commands: [app.create, app.edit, app.slides.layouts, app.check, app.slides.images.fetch, view.screenshot]
---

# Build a slide deck

A slide deck is a presentation whose numbers come from your company's data, so the same
deck can be used again next month. Ask Dipper in chat for the deck you want, or choose
**Apps → New app → Slides** to start that chat. Then change it slide by slide, present it full screen, or export it.

Every change to a deck is saved at once, and everyone who can open the deck sees it within a few seconds. There is no draft and nothing to publish. A new deck is visible only to you and admins until you share it.

**Who can do this:** Editors and developers can build a deck. Anyone who can see it can present it.

The rest of this page is the reference Dipper follows when it builds one. The deck's `app.yaml` holds `datasets`, optional `inputs`, and a `slides` object on a fixed `1600 × 900` (16:9) logical coordinate canvas.

## 1. Create the deck

```json
{ "command": "app.create", "input": { "app": "october-review", "title": "October business review", "kind": "slides" } }
```

This saves a deck with one starter title slide, which only its owner and admins can see until it is shared, and returns its link.

## 2. Add slides

Each `app.edit` batch is saved at once for everyone who can open the deck. If any part of it is wrong, none of it is saved and the error says why. To change a deck people are already using without them watching, copy it with `app.copy` and share the copy when it is ready.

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
- **Layouts:** `slide.apply_layout` replaces everything on a slide with a layout's starting elements, so use it before you place your own. The built-in layouts are `title`, `section`, `executive_summary`, `big_number`, `chart_takeaway`, `two_column`, `metric_grid`, `table_commentary`, `callout` and `blank`. `app.slides.layouts` lists these and the company's own, with their elements. To use one of the company's, pass its elements to `slide.add`.
- **Elements:** `slide.element.add`, `slide.element.update` and `slide.element.remove` name the slide in `slide`. The last two name the element in `id`.
- **Style:** `slide.theme.set` sets the whole deck's colors (`background`, `surface`, `ink`, `muted`, `accent`), fonts (`titleFont`, `bodyFont`, `numberFont`), `footer` and `showSlideNumbers`. A font is one most computers have or a Google Fonts family, such as `Playfair Display`. `numberFont` is for KPI values, tables and chart axes. A PowerPoint file names the fonts but doesn't hold them, so a computer without one shows another.

Every element has an `id`, a `kind` and a place on the canvas, `at: { x, y, w, h, z }`:

| Kind | What it takes |
|---|---|
| `text` | `content`, `role` (`eyebrow`, `title`, `subtitle`, `heading`, `body`, `callout`, `footnote`), `font`, `fontSize`, `bold`, `italic`, `align`, `color`, `background` |
| `component` | `component`: a chart, table or KPI as `component.add` takes it on a dashboard, without `id` and `at`. Its `type` is `kpi`, `line`, `bar`, `stacked_bar`, `area`, `stacked_area`, `combo`, `scatter` or `table`, and it reads one of the deck's datasets |
| `shape` | `shape` (`rect`, `rounded`, `pill`, `divider`, `line`, `arrow`), `fill`, `stroke`, `label` |
| `image` | `asset` (the id of a picture in the deck, which `app.slides.images.fetch` copies there from a web address) or `src` (an HTTPS address, blank in screenshots and downloaded files), `alt`, `fit` (`contain`, `cover`) |

Name a column as the dataset returns it, with its cube: `orders.net_revenue`, not `net_revenue`. To put a live number in a sentence, write the dataset and then the column in `content`, as in `{{headline.orders.net_revenue}}`. It reads the first row.

## 3. Check it before sharing

Run `app.check` on the deck. `slides` lists what looks wrong:

```json
{ "command": "app.check", "input": { "app": "october-review" } }
```

Fix every error, such as a box outside the slide or a dataset that doesn't exist, and every warning, such as text that overflows, overlaps or is hard to read. The check doesn't look inside a dataset, so picture each slide with `view.screenshot` (with the `slide` id) to see that each number shows. When the person is ready, share it with `app.set`.

`draft: true` and the `draft.*` commands answer that decks save live. The exception is a deck that had an open draft before decks saved live: `app.edit` adds to that draft, and viewers see it only after `draft.publish`. `draft.discard` drops it. After either, the deck saves live.

## What people do on the deck's page

These are done on the page, not in chat, so tell the person where to find them:

- **Filter it:** a deck with `inputs` shows them above the slides, and a downloaded file uses the values picked there.
- **Change a font:** select a text and pick one from the font menu. The company's own fonts come first, and any Google font can be named at the end of the list. **Theme font** goes back to the deck's own.
- **Add a picture:** choose **Add image** under the slide and pick a PNG, JPEG or SVG of up to 3 MB.
- **Set the brand:** choose **Brand and layouts** on the toolbar to change the deck's colors, chart colors, fonts, logo and footer. An SVG logo shows in current versions of PowerPoint, and may be blank in Keynote, Google Slides and file previews: use a PNG for those. Admins can save them as a company theme, add company fonts, and choose **Use for new decks** in a theme's menu.
- **Comment:** choose the comment button on the toolbar, then click or drag on the slide. Type `@` to name a coworker, which puts the comment in their Inbox. **Send to Dipper** on a thread asks Dipper to make the change, and it answers in the thread.
- **See who else is here:** their initials show on the toolbar and on the slide they are on.
- **Undo:** choose **Undo** at the top, or press ⌘Z (Ctrl+Z), to take back your own last change. It leaves what others changed since.
- **Go back to an earlier version:** choose **History** in the deck's **⋯** menu, then **Restore**. That is saved as a new version, so you can go back again.
- **Export:** choose **Share**, then **PowerPoint (.pptx)**, **PDF (16:9 deck)** or **PNG (current slide)**.
- **Freeze the numbers:** choose **View → Freeze numbers**. The deck keeps the numbers it showed at that moment until someone chooses **Unfreeze numbers**. Dipper keeps the rows in its database, and each person still sees only the numbers their access allows.
