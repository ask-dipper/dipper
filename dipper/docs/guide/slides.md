---
title: Build a slide deck
for: everyone
commands: [app.create, app.edit, app.slides.layouts, app.slides.brand.get, app.slides.brand.save, app.check, app.slides.images.fetch, view.screenshot, app.copy, app.set, draft.publish, draft.discard]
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

This saves a deck in the company's default theme with one starter slide, made from that theme's title layout, which only its owner and admins can see until it is shared, and returns its link.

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
- **Layouts:** `slide.apply_layout` replaces everything on a slide with a layout's starting elements, so use it before you place your own. Dipper's own layouts are `title`, `section`, `executive_summary`, `big_number`, `chart_takeaway`, `two_column`, `metric_grid`, `table_commentary`, `callout` and `blank`. `layout` takes one of these names or the ID of a company layout. A name takes the version in the deck's theme first, then the one the company shares, then Dipper's. `app.slides.layouts` with the deck as `app` lists what the deck can use, with each one's elements. `from` (`theme`, `company` or `dipper`) picks one when two have the same ID.
- **Elements:** `slide.element.add`, `slide.element.update` and `slide.element.remove` name the slide in `slide`. The last two name the element in `id`.
- **Style:** `slide.theme.set` sets the whole deck's colors (`background`, `surface`, `ink`, `muted`, `accent`), fonts (`titleFont`, `bodyFont`, `numberFont`), `footer`, `footerSize`, `footerColor` and `showSlideNumbers`. To apply a company theme, pass its `theme` from `app.slides.brand.get` and its ID as `themeId`. A title is bold unless its `bold` is `false`. A font is one most computers have or a Google Fonts family, such as `Playfair Display`. `numberFont` is for KPI values, tables and chart axes. A PowerPoint file names the fonts but doesn't hold them, so a computer without one shows another.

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

Fix every error, such as a box outside the slide or a dataset that doesn't exist, and every warning, such as text that overflows, overlaps or is hard to read against what is behind it. The check doesn't look inside a dataset, so picture each slide with `view.screenshot` (with the `slide` id) to see that each number shows. When the person is ready, share it with `app.set`.

`draft: true` and the `draft.*` commands answer that decks save live. The exception is a deck that had an open draft before decks saved live: `app.edit` adds to that draft, and viewers see it only after `draft.publish`. `draft.discard` drops it. After either, the deck saves live.

## What people do on the deck's page

These are done on the page, not in chat, so tell the person where to find them:

- **Filter it:** a deck with `inputs` shows them above the slides, and a downloaded file uses the values picked there.
- **Change a font:** select a text and pick one from the font menu. The company's own fonts come first, and any Google font can be named at the end of the list. **Theme font** goes back to the deck's own.
- **Add a slide:** choose **Add slide** and pick a layout. Each one is drawn as it would look in this deck, with an icon where a chart, table or number goes.
- **Add a picture:** choose **Add image** under the slide and pick a PNG, JPEG or SVG of up to 3 MB.
- **Set the brand:** choose **Brand and layouts** on the toolbar to change the deck's colors, chart colors, fonts, logo and footer. An SVG logo shows in current versions of PowerPoint, and may be blank in Keynote, Google Slides and file previews: use a PNG for those. Admins can also save [themes and layouts](#themes-and-layouts) for the company.
- **Comment:** choose the comment button on the toolbar, then click or drag on the slide. Type `@` to name a coworker, which puts the comment in their Inbox. **Send to Dipper** on a thread asks Dipper to make the change, and it answers in the thread.
- **See who else is here:** their initials show on the toolbar and on the slide they are on.
- **Undo:** choose **Undo** at the top, or press ⌘Z (Ctrl+Z), to take back your own last change. It leaves what others changed since.
- **Go back to an earlier version:** choose **History** in the deck's **⋯** menu, then **Restore**. That is saved as a new version, so you can go back again.
- **Export:** choose **Share**, then **PowerPoint (.pptx)**, **PDF (16:9 deck)** or **PNG (current slide)**.
- **Freeze the numbers:** choose **View → Freeze numbers**. The deck keeps the numbers it showed at that moment until someone chooses **Unfreeze numbers**. Dipper keeps the rows in its database, and each person still sees only the numbers their access allows.

## Themes and layouts

A **theme** is a company look for decks. It holds the colors, chart colors, fonts, logo and footer, and it can hold **layouts** of its own, such as a cover or a page of numbers. Find both under **Brand and layouts** on a deck's toolbar.

**Who can do this:** anyone who can edit a deck can apply a theme to it, change that deck's look, and add slides from any layout. Only admins can save, change or delete the company's themes and layouts, or choose the theme for new decks.

### What applying a theme does

Choose a theme on the **Themes** tab to apply it to the deck you have open.

- **It changes** the deck's colors, chart colors, fonts, logo and footer, and which layouts **Add slide** lists first. If the theme has no footer, the deck keeps its own.
- **It leaves alone** what is on each slide, where everything sits, and any color, font or size set on one element. Slides you already made don't switch to the theme's layouts.

A deck keeps its own copy of the look. If someone changes or deletes the theme later, the deck looks the same until you apply a theme again.

### What Use for new decks does

**Use for new decks**, in a theme's **⋯** menu, makes it the default. Every deck made from then on, by a person or in chat, starts in that look, and its first slide uses the theme's own title layout if it has one. Decks that already exist don't change. **Stop using for new decks** goes back to Dipper's look.

### Which layouts a deck can use

**Add slide** and the **Layouts** tab list them in three groups:

1. The layouts of the deck's theme, under the theme's name.
2. **Company layouts**, which every deck can use.
3. **Dipper layouts**.

A layout can take the place of one of Dipper's, such as the title. Then the list leaves Dipper's out. A deck made before themes held layouts has no theme recorded, so it lists the last two groups until you apply a theme.

### Build a theme with its layouts

1. Make a deck, or open one that looks right. Give it one slide for each layout you want.
2. Choose **Brand and layouts**. On the **Themes** tab, set the colors, fonts, logo and footer.
3. Type a name in **Save as company theme...** and choose **Save**. This deck now uses the theme.
4. Open the **Layouts** tab. Under **Save slides as layouts**, tick the slides, or **All slides**.
5. Name each one. It starts with the slide's title. Keep **A new layout**, or pick one of Dipper's for it to take the place of, such as **In place of Title**.
6. Check that **Save to** names your theme, then choose **Save layouts**. They are saved together. If one can't be saved, none are, and the page says why.
7. To start new decks with it, choose **Use for new decks** in the theme's menu.

Saving the look again under the same name updates the theme and keeps its layouts. **Delete theme** deletes its layouts too, and the menu says how many. Slides made from them stay as they are.

### Move older layouts into a theme

Layouts saved before themes could hold them are under **Company layouts**, and still work in every deck. To move one, choose **⋯** beside it on the **Layouts** tab, then **Move to** and the theme's name. It then shows only in decks that use that theme.

### Do it in chat or from the command line

Ask Dipper to save a deck's slides as layouts, and it asks you before it changes what the company shares. It runs `app.slides.brand.save`, which makes one commit or none:

```json
{
  "command": "app.slides.brand.save",
  "input": {
    "capture": [
      { "app": "october-review", "slide": "s1", "id": "cover", "label": "Cover", "overrides": "title", "theme": "acme_editorial" },
      { "app": "october-review", "slide": "s2", "id": "scorecard", "theme": "acme_editorial" }
    ],
    "move": { "layouts": ["old_agenda"], "theme": "acme_editorial" }
  }
}
```

- `capture` saves slides as layouts. Without `label` a layout takes the slide's title, and without `theme` every deck can use it. One with an ID already there is replaced.
- `move` puts company layouts into a theme.
- `library` replaces every theme and layout, so read `app.slides.brand.get` first and send all of it back. Use it only to change a theme by hand, or to set `defaultTheme`.

The themes and layouts are in `slides-brand.yaml` in the client repo. A theme's own are under its `layouts`.
