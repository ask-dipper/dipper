# Slides

A slide deck is an app type alongside [dashboards](apps.md), [spreadsheets](spreadsheets.md), [custom apps](custom-apps.md), and [notebooks](notebooks.md).

A team can ask Dipper for a presentation built on its governed data, refine individual slides by hand or through pinned comments, present it full screen, and export it to PDF, PowerPoint, or Google Slides.

Dipper is built for recurring, data-backed decks — weekly reviews, monthly business reviews, board updates, campaign recaps, and strategy memos — where the same deck can refresh for the next period and every figure traces back to a [metric](metrics.md). It is not trying to replace a general design tool for one-off keynotes.

Built: making a deck in chat, or from New app, which opens the chat, editing it by hand, layouts and company themes, presenting full screen, live numbers, freezing them, comments on a spot with mentions and Dipper's answers, seeing who else has the deck open, checking the layout, and exporting to PowerPoint, PDF and PNG.

Not built:

- **Deck templates** on the New app page.
- **Metric hover cards** on numbers inside a sentence.
- **Embedding company fonts in PowerPoint files.** The file names the font, which shows where it is installed.
- **`custom` elements,** and pictures of the slides for the agent to look at. The check works from sizes and positions alone.
- **Presenter view, and exporting to Google Slides.**
- **In the working view:** sending an element backward, the `G` key for the grid overview, and reordering slides inside the grid. The thumbnail rail reorders them.

## The finished experience

A person opens **Apps → New app → Slides** (or asks in chat for a deck). Dipper asks what the deck is for, picks a presentation method and layouts, queries governed datasets, builds the deck, and checks each slide visually before showing it.

1. **Every slide is a 16:9 canvas.** Agents and editors place text, charts, numbers, tables, shapes, and images freely, or start from a layout preset and adjust from there.
2. **Every figure is governed.** Charts, numbers, tables, and inline metric values read the workspace's Cube model under the viewer's access rules. A deck can stay live or freeze its numbers for an approved edition.
3. **Presenting feels native.** True full screen, keyboard navigation, live chart tooltips, and a synced presenter view with speaker notes.
4. **Feedback lands where it belongs.** Anyone who can see the deck can pin a comment to an element or drag a box over a region. Editors can aim comments straight at Dipper to change the deck.
5. **Decks travel.** Export to one-slide-per-page PDF, editable PowerPoint (`.pptx`), or Google Slides. Dipper doesn't bring in a PowerPoint or PDF file: describe the deck in chat, and set the company's colors, fonts and layouts once under Brand and layouts.

## Saving

A deck is one live document, as in Google Slides. There is no draft and nothing to publish.

- **Every change saves at once,** from the page, chat, the CLI or MCP, and everyone who can open the deck sees it. A new or copied deck is saved at once too, where only its owner and admins see it until it is shared, as a new [spreadsheet](spreadsheets.md) is.
- **A batch is all or nothing.** It is applied to the newest saved deck, so two people changing different elements both keep their changes, and it is one commit in the client repo as the person. A batch that doesn't apply, or would leave the deck invalid, is refused with the reason and the saved deck stays as it was. The checks are the ones [publish](edit-lifecycle.md#app-drafts) makes. Cube is asked only when the batch changes what the deck reads, so moving a box doesn't wait for it.
- **The page says how saves stand:** Saving, Saved, or Couldn't save with the reason. It keeps trying while it can't reach the server, and the person's edits stay on the page meanwhile.
- **Open decks keep up.** A viewer's page and an editor's both show others' changes within five seconds, and keep what is being typed, the slide shown, and a presentation on its slide.
- **Undo** takes back the person's own edits since they opened the page, newest first. It leaves anything someone else has changed since, and edits made by chat. Freezing has its own button to turn it off. [History](edit-lifecycle.md#history-and-restore) lists every saved change, and Restore saves an earlier version as a new one, so it can be taken back the same way.
- **Who may change it** is as for any app: [role, sharing by name](access.md#sharing-with-one-person), Lock and archive. Sharing, owner, Lock, archive and deletion still [ask first](commands.md) in chat. Creating and editing a deck don't.
- **A draft from before decks saved live** stays with its Draft mark, Review, Publish and Discard, and viewers don't see it. Changes to that deck join the draft. Once someone publishes or discards it, the deck saves live, and no new draft starts.

## The deck file

A deck is an `app.yaml` file in the client repo (`apps/<id>/app.yaml`) with `kind: slides`, edited through typed ops and serialized to human-readable YAML. It shares [datasets and inputs](datasets.md), [drafts, review, publish, lock, and history](edit-lifecycle.md), and [access rules](access.md) with every other app.

```yaml
# clients/acme/apps/monthly-review/app.yaml
id: monthly-review
kind: slides
title: Monthly business review
theme: acme-deck              # workspace theme + deck brand defaults
inputs:
  - name: period
    kind: date_range
    default: last_complete_month
datasets:
  revenue_by_channel:
    cube: orders
    measures: [orders.net_revenue]
    dimensions: [orders.marketing_channel]
    time: { dimension: orders.created_at, range: $period }
slides:
  - id: s1
    layout: title
    notes: "Welcome everyone. Two headlines this month..."
    elements:
      - id: e1
        kind: text
        at: { x: 120, y: 240, w: 1100, h: 160, z: 1 }
        role: title
        content: "October business review"
```

- **Logical canvas.** Every slide uses a fixed `1600 × 900` coordinate space (16:9). Positions (`x, y, w, h`) are in canvas units and scale cleanly to any screen, 16:9 PDF page, and widescreen PowerPoint (`13.333" × 7.5"`).
- **Free placement and layers.** Unlike a dashboard's 12-column grid, elements do not float upward and may overlap. Each element has an explicit layer order (`z`) and optional alignment/padding rules.
- **No data in Git.** Like dashboards and spreadsheets, the published file holds definitions, layout, and narrative text — never raw warehouse rows or chat transcripts. Frozen editions ([below](#live-and-frozen-numbers)) store their snapshot values in Dipper's database under the same access rules as notebooks.

## Elements

Every item on a slide is a typed element. Typing elements — rather than generating opaque HTML or React for the whole slide — is what makes hand editing, spatial comments, layout checks, and editable PowerPoint export possible.

| Element | What it shows | PowerPoint export |
|---|---|---|
| `text` | Headings, body copy, bullets, callouts, footnotes, and inline live metric tokens | Native editable text box |
| `component` | One of Dipper's own [components](apps.md), a chart, table, or KPI, bound to a dataset and drawn as on a dashboard | Native editable chart or table. A chart PowerPoint can't draw as one, such as one too large, becomes a table |
| `shape` | Rectangles, rounded cards, lines, arrows, dividers, pills, and callout containers | Native shape or line |
| `image` | Workspace brand assets (logos) or uploaded images, with `contain` or `cover` fit | Embedded image |
| `custom` | An isolated [custom component](custom-components.md) for bespoke diagrams or visuals | High-DPI PNG |

- **Inline metric tokens (Stage 2).** Text elements can reference a dataset cell (for example, `{{headline.net_revenue}}`) so narrative sentences stay in sync with charts when the period refreshes, and show a metric hover card in view mode. Stage 1 keeps text plain and updates copy through the agent or hand edits.
- **Brand assets and images.** Images uploaded to a deck or saved as workspace brand assets (such as logos) live in the client repo (within Dipper's file-size limits) or workspace asset storage, referenced by ID so the agent can place them reliably across slides.
- **Pictures from the web.** Dipper copies a PNG, JPEG or SVG of up to 3 MB from its address into the deck, after [asking about a new site](agent-runtime.md#untrusted-content). An image can also link to an address, but the headless browser [loads nothing from outside hosts](apps.md#images-and-links), so a linked picture is blank in screenshots and downloaded files, and the check warns about it.
- **Governed by default.** Charts, numbers, and tables reuse Dipper's existing chart renderer, series color mapping (`colors.yaml`), good/bad colors, and metric hover cards.

## Layouts, presets, and brand styling

Layouts and presentation skills are separate. **Layouts** define how a single slide looks; **skills** define how an argument runs across slides.

- **Built-in layouts:** Title, Section divider, Executive summary, Big number (1–3 KPIs), Chart + takeaway, Two-column comparison, Metric grid, Table + commentary, Quote / callout, and Blank canvas.
- **Presets are starting points, not cages.** Choosing a layout places named slots on the canvas with balanced margins, type scale, and spacing. Both the agent and an editor can move, resize, add, or remove any element afterward without breaking the slide.
- **Workspace brand themes.** A company can define one or more brand themes in `slides-brand.yaml` in the client repo, over the workspace [theme](themes.md): slide background, card, text, quiet text, accent, good and bad colors, up to 8 chart colors, title and body fonts, a logo in one corner, and a footer with slide numbers. Charts, tables and KPIs on a slide take them too, on the page and in PowerPoint. Text needs 4.5:1 contrast on the background, and quiet text and chart colors 3:1, or the theme can't be saved. A footer's text has a size and color of its own, which needs 3:1 too. Applying a theme replaces the deck's look, and keeps the deck's own footer when the theme has none. It never changes what is on a slide, where it sits, or a style set on an element.
- **Default theme.** An admin picks the theme each new deck starts with, whether a person or Dipper makes it. A new deck's first slide uses the theme's title layout, or else the company's. Changing a theme or the default never changes a deck already made.
- **Logos and fonts.** A logo (PNG, JPEG or SVG) or font (WOFF2, WOFF, TTF or OTF) of up to 3 MB is kept in Dipper's database under an id that themes, layouts and decks name, since the client repo holds text alone. Anyone signed in can read one. Font files group into families by their names, such as `AcmeSans-Bold.woff2`. Any editor can add a logo to a deck. Only admins add to the company's fonts, themes and layouts. A slide can also name any Google font, which Dipper's server fetches; a company font of the same name comes first. Replacing a logo adds a new file, so a deck already made keeps the one it has until its theme is applied again. Saving a slide as a layout copies its pictures to the brand, so they show in every deck.
- **Editable company layouts and custom presets.** A workspace can **override and customize any built-in layout preset** (for example, adjusting Title, Executive summary, or Chart + takeaway to match its master slides) and **add its own custom layout presets** in the client repo.
- **Theme layouts.** A theme holds layouts of its own, and the company can also share some with every deck. A deck copies its theme's look and records its id, which decides the layouts it lists: the theme's, then the company's, then Dipper's, where a version of a built-in layout takes its place. **Add slide** and the agent both follow that order. The list draws each layout's own elements in the deck's look, and reads no data. A slide keeps the elements it was given, so a later change to a layout, or a deleted theme, never changes a deck. A deck that records no theme lists the last two.
- **Building a set.** An admin saves several slides of a deck to a theme as layouts at once, in one commit or none, and can move shared layouts into a theme.

## Skills and templates

In keeping with Dipper's core/template split, general presentation craft ships in Dipper core while business-specific deck types live in `templates/` or the client repo.

- **Built-in skills (in `dipper/`):**
  - `build-a-deck` — the core workflow: clarify audience and goal, query governed data, outline action titles, pick layouts, assemble slides, run automated visual checks, and inspect rendered slides before presenting the deck.
  - Universal presentation methods that apply to any company, such as `pyramid-principle` (answer-first structure, SCQA opening, action titles that state the takeaway, MECE supporting slides) and `review-a-deck` (full slide quality review: title-only story flow, chart-to-claim alignment, typos and copy polish, layout/overflow/overlap checks via `app.check`, and number validation).
- **Templates (in `templates/`):** business-specific starting points on the **New app** page — such as Monthly business review, Investor update, Board deck, and Promotion recap — each with its own `SKILL.md` and preview images.
- **Workspace skills (in the client repo):** a team can save its own recurring deck method (for example, "Monday leadership deck") as a [skill](skills.md) so anyone can run it and get the same structure every time.

## Visual checks before showing a deck

Free canvas placement makes clipped text and accidental overlaps easy to create. Before the agent finishes building or editing a deck, Dipper runs an automated layout check on every changed slide:

- **Overflow and clipping:** detects text boxes or tables whose rendered content overflows their bounds.
- **Unintended overlaps:** flags text overlapping charts, tables, or other text (while allowing intentional backgrounds, cards, and badges).
- **Readability:** checks minimum font size, contrast against what is drawn behind the text (its own background, the shape it sits on, or the slide), saying nothing where a picture or part of a shape makes that unclear, and empty/errored datasets.
- **Visual inspection:** renders slide screenshots in headless Chromium so the agent can inspect hierarchy, whitespace, and alignment and fix issues before handing the deck to the person.

## Live and frozen numbers

Recurring decks need live numbers; approved decks need stability.

- **Live by default.** Opening a deck queries its datasets using the viewer's groups, row policies, and `pii` scope, and the deck's current input values (such as date range). Changing the period updates every live chart, table, number, and inline metric token.
- **Refresh for a new period.** An editor can switch the deck's period (or duplicate the deck for a new month) and ask Dipper to update the narrative takeaways and speaker notes to match the new numbers.
- **Freeze numbers.** An editor can freeze a deck's numbers as they are now (for example, "Q3 Board Deck — frozen Oct 5").
  - Frozen slides display the exact values and charts captured at freeze time, with a quiet badge showing the freeze timestamp and a hover link to each metric's definition.
  - **Access still holds.** A frozen deck never exposes restricted metrics or `pii` values to viewers who lack the required groups or scopes. Restricted elements render as locked for those viewers, matching [notebooks](notebooks.md#sharing) and [access](access.md).
  - An editor can unfreeze or re-freeze at any time.

## Editing by hand

Asking an agent to fix a typo or nudge a chart ten pixels is slow. Editors get quiet, direct manipulation on the canvas alongside chat:

- **Inline text editing:** click any text element to edit copy, bold/italic, bullets, alignment, and font size.
- **Canvas manipulation:** drag to move, drag handles to resize, snap to alignment guides and slide margins, nudge with arrow keys, reorder layers (bring forward / send back), duplicate, and delete.
- **Slide management:** add slide from layout, duplicate, reorder in the thumbnail rail or grid overview, hide/skip slide, and edit speaker notes.
- **Same ops.** Every hand edit sends the same typed op the agent uses and [saves at once](#saving), with Undo and History.

## Navigation and presenting

Presenting is a first-class mode, not a stripped-down dashboard view.

- **Working view:** left slide filmstrip, centered 16:9 canvas scaled cleanly to the window, collapsible speaker notes drawer below, and the Dipper chat panel on the right. A grid overview (`G`) shows all slides for reordering and checking the story arc.
- **Internal sharing links:** every deck and slide has a direct workspace URL (`/apps/<id>?slide=<slideId>`) with **Copy link** and **Copy slide link** actions. Links enforce workspace sign-in and group access like any other app. External (anonymous) sharing links are not built; PDF, PowerPoint, and Google Slides exports cover outside audiences.
- **Full-screen presentation mode:**
  - Uses the browser Fullscreen API to fill the display (not just the browser viewport), cleanly letterboxed to 16:9.
  - **Keyboard navigation:** `→`, `↓`, `Space`, `PageDown` for next slide; `←`, `↑`, `PageUp` for previous; `Home` / `End` for first/last; type a slide number + `Enter` to jump; `G` for slide overview; `Esc` to exit. Key handling is owned by the host shell so focus inside a chart or custom element never traps `Esc` or arrow keys.
  - **Subtle controls:** a minimal bottom bar appears on mouse move (slide counter, previous/next, overview, presenter view, exit) and fades out while idle.
  - **Live charts stay interactive:** hovering a chart shows tooltips and metric definitions without leaving full screen.
- **Presenter view:** opens a synced second window showing the current slide, next slide preview, speaker notes with adjustable text size, elapsed timer, and quick slide jumper.

## Comments and collaboration

People review decks spatially — pointing at a specific chart, headline, or awkward corner — and want Dipper to act on that feedback directly.

- **Pin to an element or an area:**
  - Click any element to attach a comment to its ID.
  - Drag a rectangle anywhere on the slide to attach a comment to a canvas region `(x, y, w, h)` along with the elements intersecting that box.
- **Direct comments to Dipper:**
  - Any editor can ask Dipper inside a comment thread (for example, "Tighten this headline to one line", "Break this chart out by channel", or "Balance the spacing in this box").
  - Dipper receives the slide definition, the pinned element IDs or region box, and a screenshot of the slide, changes the deck, and replies in the thread summarizing what changed, with a link to each element it changed. It [posts that reply without asking](commands.md), unless it names someone. Resolving the thread is left to the person. The work itself shows in the chat.
  - **Batch address:** an editor can leave comments across multiple slides and ask Dipper to address all open comments in one pass.
- **Team threads:**
  - Anyone who can open the deck can leave comments, reply, mention coworkers, and resolve or reopen threads, unless it is [shared with them by name](access.md#sharing-with-one-person) to view alone.
  - **Mentions:** typing `@` lists everyone who can open the deck. The comment goes to each person named as an [Inbox](inbox.md) item that opens it on its slide. Naming someone who can't open the deck is refused, so a mention never hints at a deck to someone outside it. The Inbox item keeps its copy of the words if the comment is changed or deleted later.
  - **Changing and deleting:** only whoever wrote a comment changes its words, and it then shows as edited. They can delete it too, as can the deck's owner and admins. Deleting the comment a thread opened with deletes the thread, so once someone else has replied only the owner and admins can. A deleted comment doesn't come back.
  - **New marks:** a thread with something from someone else that the person hasn't opened is marked **New**, for that person alone. What Dipper answers for them counts.
  - **Live:** an open deck reads its comments again every five seconds.
  - Only editors can trigger Dipper edits from a comment; a viewer's comment stays a team review note for an editor to act on.
  - Mentioning a slide or element in the main chat panel uses Dipper's existing pointing behavior — scrolling to the slide and highlighting the element — and selecting an element or region on the canvas can attach it straight to chat.
- **Who is here:** everyone with the deck open shows by their initials on the toolbar and on the slide they are on, with a frame around what they have selected. Choosing someone on the toolbar goes to their slide. Someone who closes the deck, or whose tab is hidden, is gone within about 15 seconds. It is kept in the server's memory alone, so nothing records who looked at what.
- **Storage and privacy:** comments are stored in Dipper's workspace database (not committed to the slide YAML), follow the deck's visibility and group access, and never reveal restricted data to viewers without access. Removing a deck deletes its comments, so a later deck with the same ID never shows them.

## Export

Decks must travel outside Dipper without losing quality or editability.

All exports run through Dipper's typed `export.app` command (from the UI, chat, or CLI) and enforce the caller's access rules, `pii` scope, and current inputs (or frozen snapshot).

- **PDF (`format: pdf`):** renders one crisp 16:9 page per visible slide via headless Chromium, preserving vector text, sharp charts, and exact slide styling. Skipped slides are excluded by default, with an option to include them or export with speaker notes.
- **PowerPoint (`format: pptx`):** generates a native widescreen (`13.333" × 7.5"`) `.pptx` file.
  - Text, shapes, tables, images, and speaker notes map to native editable PowerPoint objects.
  - Standard charts (line, bar, stacked bar, scatter) export as native editable PowerPoint charts with their underlying data tables; a chart that can't be drawn as one, such as one too large, becomes an editable table of its numbers. `custom` elements will export as high-DPI PNG once they are built.
- **Google Slides:** exports using the person's own Google Drive / Google Slides sign-in (extending Dipper's Google connector with explicit write scope and Dipper's standard action confirmation). Dipper converts the generated `.pptx` into a native Google Slides deck in the person's Drive and returns the link — giving full editability in Google Slides without maintaining two separate slide generators.

## Commands and access

Everything a person does on the page goes through typed commands, reachable from the CLI, chat, and web UI:

- `app.edit` — typed ops on slides and elements (add, move, resize, restyle, reorder, set notes, apply layout, freeze/unfreeze), saved at once.
- `app.check` — on a deck, adds `slides`: the layout, overflow, overlap, and contrast problems it finds, each with its slide and element.
- `app.slides.brand.get`, `app.slides.brand.save` — the workspace's deck themes, layouts, fonts and default theme.
- `app.slides.brand.files.add`, `app.slides.brand.fonts.add`, `app.slides.brand.files.get` — the brand's logos and fonts.
- `export.app` — extended with `format: pptx` and `format: google_slides` alongside `pdf` (one page per slide for decks) and `png` (single slide).
- `app.slides.comments.list`, `app.slides.comments.add`, `app.slides.comments.reply`, `app.slides.comments.resolve`, `app.slides.comments.edit`, `app.slides.comments.delete`, `app.slides.comments.seen` — spatial comments attached to a slide, element, or region.
- `app.slides.people` — whom a comment can name. `app.slides.here` — says which slide the caller is on, and reads who else has the deck open.

Role rules match the rest of Dipper:

| Action | Viewer | Editor | Developer / Admin |
|---|---|---|---|
| View, present, export (within access) | Yes | Yes | Yes |
| Leave, change, delete and reply to their own comments | Yes | Yes | Yes |
| Delete anyone's comment | No | The deck's owner | Admin |
| Make, edit by hand, ask Dipper via comments, freeze | No | Yes (unless locked) | Yes (admin overrides lock) |
| Manage workspace deck themes, layouts and fonts, and Google write connector | No | No | Admin |

## Rollout order

Build in self-contained stages, validating each on Acme before moving on:

1. **Usable deck and navigation:** `kind: slides` schema and ops, typed canvas elements (`text`, `chart`, `number`, `table`, `shape`, `image`), core layout presets, basic hand editing (edit text, move, resize, delete), workspace logo/image placement, internal deck/slide sharing links, true full screen with keyboard navigation, `build-a-deck` skill, and automated layout/visual checks.
2. **PDF export, inline metric tokens, and frozen numbers:** one 16:9 page per slide via `export.app`, inline live metric tokens (`{{dataset.field}}`) in text elements, and frozen numbers.
3. **Spatial comments and storytelling skills:** element and region comments, Dipper comment execution (single and batch), `pyramid-principle` and `review-a-deck` built-in skills, and initial business deck templates in `templates/`.
4. **PowerPoint and Google Slides export:** native `.pptx` generation with editable text/tables/charts and speaker notes, followed by Google Slides export via the person's Google sign-in, plus presenter view.

## Implementation plan (PRs)

Each PR is scoped to one reviewable, self-contained slice that passes `pnpm check-fast`, `pnpm check:lint`, and `pnpm check:types`.

### Stage 1: Usable deck, hand editing, presenting, and visual QA

1. **PR 1 — Slides schema, typed ops, and `app.slides.edit`** (`packages/contracts`, `packages/core`, `packages/cli`)
   - Add `kind: slides` to the app schema (`1600 × 900` logical canvas, slide metadata, `notes`, `hidden`, typed elements `text`, `chart`, `number`, `table`, `shape`, `image`, `custom` with `x, y, w, h, z`).
   - Implement `app.slides.edit` ops (slide CRUD/reorder, element CRUD/move/resize/restyle/layer, set notes) with live saving, undo, validation, and YAML round-trip serialization.
   - Wire `kind: slides` into app creation and CLI command parity.

2. **PR 2 — Workspace brand themes and editable company layout presets** (`packages/contracts`, `packages/core`, `packages/ui`)
   - Add built-in layout presets (Title, Section divider, Executive summary, Big number, Chart + takeaway, Two-column comparison, Metric grid, Table + commentary, Quote/callout, Blank canvas) and an `applyLayout` op that places editable slots without locking the canvas.
   - Add workspace brand themes (named deck themes in the client repo extending [themes](themes.md) with slide background, surface, accent, title/body/number fonts, logo slot, footer/slide numbers, and WCAG contrast checks) plus a theme editor for admins/editors.
   - Support **editing/overriding built-in layout presets** per workspace and **adding custom company layout presets** in the client repo, surfaced in the **Add slide** menu and `build-a-deck`.

3. **PR 3 — Workspace brand assets and slide image uploads** (`packages/contracts`, `packages/core`, `packages/server`, `packages/ui`)
   - Add upload, storage, and typed commands for workspace brand assets (logos) and deck images referenced by ID, served under workspace access rules and safe CSP.
   - Support `contain` and `cover` fit modes on `image` elements so the agent and editors can place logos and visuals reliably.

4. **PR 4 — Slide canvas renderer, working view, and internal sharing links** (`packages/ui`, `packages/charts`)
   - Build the Slides app page: left slide filmstrip (add from layout, duplicate, reorder, hide/skip), centered scaled 16:9 canvas, collapsible speaker notes drawer, grid overview (`G`), and chat panel integration.
   - Render all typed elements reusing governed charts, `colors.yaml`, good/bad colors, and metric hover cards.
   - Add slide deep links (`/apps/<id>?slide=<slideId>`) with **Copy link** and **Copy slide link** actions.

5. **PR 5 — Direct hand editing on the canvas** (`packages/ui`)
   - Inline text editing (copy, bold/italic, bullets, alignment, font size) and speaker notes editing.
   - Drag to move, resize handles, alignment guides/margin snapping, arrow-key nudging, layer ordering, duplicate, and delete — all dispatching `app.slides.edit` ops that save at once, with undo.

6. **PR 6 — Full-screen presentation mode and keyboard navigation** (`packages/ui`)
   - True browser Fullscreen API with 16:9 letterboxing and auto-hiding bottom controls on mouse move.
   - Host-owned keyboard navigation (`→`/`↓`/`Space`/`PageDown`, `←`/`↑`/`PageUp`, `Home`/`End`, number + `Enter`, `G`, `Esc`) that never gets trapped by focused charts or custom elements.
   - Keep live chart tooltips and metric definitions interactive while presenting.

7. **PR 7 — Automated visual QA (`app.check`) and `build-a-deck` skill** (`packages/core`, `packages/server`, `packages/cli`)
   - Extend `app.check`: renders changed slides in headless Chromium, checks text/table overflow, unintended overlaps, minimum font size, contrast, and empty/errored datasets, and returns structured diagnostics plus slide screenshots.
   - Ship the built-in `build-a-deck` skill guiding the agent from audience and governed queries through action titles, layouts, and visual QA.

### Stage 2: PDF export, inline metric tokens, and frozen numbers

8. **PR 8 — One-slide-per-page PDF export and single-slide PNG** (`packages/core`, `packages/ui`)
   - Extend `export.app` for `kind: slides`: `format: pdf` renders one 16:9 page per visible slide via Playwright (with options for hidden slides and speaker notes); `format: png` captures a single slide.
   - Add Export → PDF / PNG to the Slides header menu, enforcing caller access and `pii` rules.

9. **PR 9 — Inline metric tokens** (`packages/contracts`, `packages/core`, `packages/ui`)
   - Support `{{dataset.field}}` tokens inside `text` elements, formatted with the metric's number format, updating on period refresh, showing metric hover cards in view mode, and validating references as they are saved.

10. **PR 10 — Frozen numbers and period refresh** (`packages/contracts`, `packages/core`, `packages/server`, `packages/ui`)
    - Add freeze/unfreeze ops that snapshot dataset results, chart data, numbers, and resolved inline metric tokens into Dipper's database with a freeze timestamp badge.
    - Enforce group, row, and `pii` access strictly so restricted elements render as locked for viewers without access.
    - Support period refresh workflows where changing deck inputs updates live slides and lets the agent draft updated takeaways and notes.

### Stage 3: Spatial comments and storytelling skills

11. **PR 11 — Spatial comments data model, commands, and team threads** (`packages/contracts`, `packages/core`, `packages/server`, `packages/ui`)
    - Store deck comments in Dipper's workspace database (outside slide YAML) under the deck's access rules.
    - Implement `comment.list`, `comment.add`, `comment.reply`, and `comment.resolve`, supporting both element pins (`elementId`) and dragged canvas regions `(x, y, w, h)` with intersecting elements.
    - Add thread UI for viewers and editors (comment, reply, mention, filter open/resolved, resolve/reopen).

12. **PR 12 — Directing comments to Dipper and chat pointing** (`packages/core`, `packages/ui`, `packages/agent`)
    - Let editors ask Dipper inside a comment thread or run **Address all open comments** in one batch: pass slide YAML, pinned element/region, and slide screenshot to the agent, apply edits to the deck, link changed elements, and reply in-thread.
    - Wire Dipper's existing chat pointing (`pointing.ts`) so mentioning a slide or element navigates to and highlights it, and selecting an element or region attaches it to chat.

13. **PR 13 — Storytelling built-in skills and business deck templates** (`dipper/packages/core/src/skills/built-in/`, `templates/`)
    - Ship universal built-in skills in `dipper/`: `pyramid-principle` and `review-a-deck`.
    - Add initial business deck templates in `templates/` (Monthly business review, Investor update, Board deck, Promotion recap), each with `SKILL.md` and `light.webp` / `dark.webp` previews.

### Stage 4: PowerPoint export, Google Slides export, and presenter view

14. **PR 14 — Native PowerPoint (`.pptx`) export** (`packages/core`, `packages/ui`)
    - Extend `export.app` with `format: pptx` (`13.333" × 7.5"`): native editable text boxes, shapes, tables, embedded images, speaker notes, and native editable PowerPoint charts (line, bar, stacked bar, scatter) with embedded data tables; a table in place of a chart that can't be drawn as one.
    - Enforce caller access, `pii` rules, and frozen snapshots.

15. **PR 15 — Google Slides export** (`packages/core`, `packages/server`, `packages/ui`)
    - Extend Dipper's Google connector with opt-in Drive/Slides write scope (admin-enabled, person-consented, confirmed via Dipper's action approval).
    - Implement `export.app` with `format: google_slides` by converting the generated `.pptx` into a native Google Slides deck in the person's Drive and returning the link.

16. **PR 16 — Synced presenter view** (`packages/ui`)
    - Pop-out second window synced with the audience display: current slide, next slide preview, speaker notes with adjustable font size, elapsed timer, and quick slide jumper.

## How we prove it

On Acme's synthetic data:

1. Ask Dipper in chat to build a 6-slide monthly business review using `pyramid-principle`. Verify every number matches Cube, automated visual checks catch and fix any overflow or overlap, and the deck presents cleanly in true full screen with arrow keys and `Esc`.
2. Make a hand edit to a headline, pin a comment to a chart asking Dipper to split it by channel, and drag a box over a crowded section asking Dipper to tighten spacing. Verify all edits save live and commit clean YAML.
3. Freeze the deck, verify a restricted viewer cannot see restricted metrics, and export the deck to PDF and PowerPoint. Open the `.pptx` and verify text, tables, charts, and speaker notes are editable and visually faithful.

## Open questions

- **Canvas coordinate precision vs. responsive font scaling:** how strictly to lock font metrics between Chromium rendering and PowerPoint (`pptx`) so line wrapping stays identical across the browser, PDF, and PowerPoint.
- **Scheduled deck refreshes:** once routines support running skills against apps, whether a routine should automatically make a refreshed copy each month with updated takeaways, for an editor to check and share.
