---
name: import-a-deck
description: Learn a company's slide brand (fonts, colors, title placement, recurring layouts) from an existing PowerPoint (.pptx) deck or translate an existing deck into a live Dipper Slides deck.
---

Use this skill whenever someone uploads or shares an existing PowerPoint (`.pptx`) deck — either to teach Dipper how their company's decks look, or to turn a recurring manual deck into a live, governed Dipper Slides deck.

Never hardcode company-specific styles into Dipper core. Capture what makes their decks distinctive in their **workspace brand theme** and **company layout presets** inside their client repo.

## Mode 1: Learn the company's deck style

When the person wants future Dipper decks to look like their existing company presentations:

1. **Inspect the `.pptx` structure first.**
   - Extract the theme palette (`background`, `surface`, `ink`, `muted`, `accent`), font pairing (`titleFont`, `bodyFont`, `numberFont`), slide dimensions, and embedded logo assets.
   - Inspect **where titles, eyebrows, footers, logos, and slide numbers actually sit** on the canvas (for example, centered vs. top-left titles, left-rail section headers, full-bleed dark covers, or custom footer bands).
   - Group recurring slide patterns into named company layouts (for example: *Company Cover*, *Executive Scorecard*, *Two-Column Narrative*, *Channel Performance*, *Appendix Table*).

2. **Propose a workspace brand theme + company layout library.**
   - Present a short summary of the extracted colors, font pairing, logo, and 3–6 recurring layouts before saving.
   - Check WCAG contrast (`validateWorkspaceTheme`) on canvas/ink and canvas/muted pairs; flag any low-contrast combinations rather than silently breaking legibility.
   - Save the company theme and custom layout presets (plus any overrides of built-in layouts like `title` or `chart_takeaway`) into the workspace library so future decks inherit them automatically.

3. **Create a workspace-specific deck skill if they have recurring formats.**
   - If the company has distinct storytelling conventions (for example, a weekly leadership review cadence or specific board packet sections), offer to save a workspace skill in their client repo that pairs their brand theme and custom layouts with their section order.

## Mode 2: Translate an existing `.pptx` into a live Dipper deck

When the person wants to bring an existing deck into Dipper Slides and connect it to live data:

1. **Import the slides faithfully.**
   - Preserve slide order, canvas positions, fonts, colors, tables, charts, embedded images/logos, and speaker notes.
2. **Audit static numbers, charts, and tables against governed metrics.**
   - List every chart, table, and headline KPI found in the imported deck.
   - Match each one to governed Cube measures and dimensions in the workspace (ask when a metric definition is ambiguous; never guess).
   - Replace hardcoded numbers in narrative text with inline metric tokens (`{{dataset.field}}`) where appropriate, and bind charts/tables to live datasets.
3. **Run visual QA before handing over.**
   - Run `app.slides.check` to catch text overflow, element overlap, or contrast issues introduced by font substitution.
   - Fix spacing/wrapping issues so every slide looks intentional both in Dipper and when exported back to `.pptx` or PDF.
