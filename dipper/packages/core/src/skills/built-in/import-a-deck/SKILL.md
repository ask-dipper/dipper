---
name: import-a-deck
description: Learn a company's slide brand (fonts, colors, title placement, recurring layouts) from an existing PowerPoint (.pptx) deck or translate an existing deck into a live Dipper Slides deck.
---

Use this skill whenever someone wants to use an existing PowerPoint (`.pptx`) deck — either to teach Dipper how their company's decks look, or to turn a recurring manual deck into a live, governed Dipper Slides deck.

Never hardcode company-specific styles into Dipper core. Capture what makes their decks distinctive in their **workspace brand theme** and **company layout presets** inside their client repo.

## Getting the file in

Chat can't take a PowerPoint file, so the person brings it in on a deck's page. If there is no deck yet, create one with `app.create` and `slides: true`. Then tell them to open it and choose **Brand and layouts → Import .pptx**, pick the file, and choose:

- **Apply brand & save layouts** to keep its look for later decks (Mode 1).
- The button that imports its slides to replace this deck's slides with the file's (Mode 2).

Wait until they say it's done. Then read what arrived with `app.slides.brand.get` or `app.draft.get`. Never describe a file you haven't read this way.

## Mode 1: Learn the company's deck style

When the person wants future Dipper decks to look like their existing company presentations:

1. **Read what the import saved** with `app.slides.brand.get`.
   - Check the theme palette (`background`, `surface`, `ink`, `muted`, `accent`), font pairing (`titleFont`, `bodyFont`, `numberFont`). The theme holds no logo: add one to a slide as a picture.
   - Look at **where titles, eyebrows, footers, logos, and slide numbers actually sit** on the canvas (for example, centered vs. top-left titles, left-rail section headers, full-bleed dark covers, or custom footer bands).
   - Give recurring slide patterns clear company names (for example: *Company Cover*, *Executive Scorecard*, *Two-Column Narrative*, *Channel Performance*, *Appendix Table*).

2. **Propose any corrections to the workspace brand theme and company layouts.**
   - Present a short summary of the colors, font pairing, and 3–6 recurring layouts before changing anything.
   - Check WCAG contrast on canvas/ink and canvas/muted pairs; flag any low-contrast combinations rather than silently breaking legibility.
   - Save corrections (plus any overrides of built-in layouts like `title` or `chart_takeaway`) with `app.slides.brand.save`. It replaces the whole library, so send everything worth keeping. Future decks can then use them.

3. **Create a workspace-specific deck skill if they have recurring formats.**
   - If the company has distinct storytelling conventions (for example, a weekly leadership review cadence or specific board packet sections), offer to save a workspace skill in their client repo that pairs their brand theme and custom layouts with their section order.

## Mode 2: Translate an existing `.pptx` into a live Dipper deck

When the person wants to bring an existing deck into Dipper Slides and connect it to live data:

1. **Read the imported slides** with `app.draft.get`.
   - The slides, text, speaker notes and pictures are saved. Each chart and table is a Dipper component over a derived dataset whose SQL holds the file's own numbers, which Dipper marks as a custom calculation until you replace it.
2. **Audit static numbers, charts, and tables against governed metrics.**
   - List every chart, table, and headline KPI found in the imported deck.
   - Match each one to governed Cube measures and dimensions in the workspace (ask when a metric definition is ambiguous; never guess).
   - Replace hardcoded numbers in narrative text with inline metric tokens (`{{dataset.field}}`, where the field is the full column name) where appropriate, and bind charts/tables to live datasets.
3. **Run visual QA before handing over.**
   - Run `app.check` with `draft: true` and read `slides` to catch text overflow, element overlap, or contrast issues introduced by font substitution.
   - Fix spacing/wrapping issues so every slide looks intentional both in Dipper and when exported back to `.pptx` or PDF.
