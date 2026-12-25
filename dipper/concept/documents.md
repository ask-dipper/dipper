# Document apps

A team can write a business review or analysis as a document that combines prose with live governed components from the warehouse, then read or present it from the same file.

## App file

A document app is an `app.yaml` file with a `document` key alongside its [datasets and inputs](datasets.md) and an empty `layout: []`. It shares the app shell, [access rules](access.md), locking, archiving, and [edit lifecycle](edit-lifecycle.md) with grid apps.

```yaml
id: march-review
title: March business review
owner: maya@acme.com
inputs:
  range:
    type: date_range
    default: { operator: in_last, count: 6, unit: month, completed: true }
datasets:
  revenue_monthly:
    measures: [sales.net_revenue]
    timeDimension: { dimension: sales.happened_at, granularity: month, dateRange: $range }
document:
  blocks:
    - id: intro
      type: text
      text: Both regions grew in March, led by wholesale reorders.
    - id: rev_block
      type: component
      component:
        id: rev_trend
        type: line
        dataset: revenue_monthly
        y: [sales.net_revenue]
      aside: East accounted for 80% of March growth.
    - id: outlook
      type: heading
      text: April outlook
    - id: sep
      type: divider
layout: []
```

- **Blocks** are listed in reading order under `document.blocks`. Each block has a stable `id`:
  - `text`: Markdown prose with inline emphasis and code. Like Markdown notes in [Apps and hubs](apps.md#components), it draws no external images.
  - `heading`: A section heading (`level` 1, 2, or 3; defaults to 2) that also appears in the document's section outline.
  - `bullet`: A bulleted list item with inline emphasis.
  - `numbered`: A numbered list item; consecutive numbered items number automatically.
  - `divider`: A horizontal rule separating sections.
  - `component`: A governed Dipper chart, table, or KPI or [shared custom component](custom-components.md#sharing-one) (with no grid `at`, excluding `driver_tree`) bound to the app's datasets and inputs, with optional `aside` commentary shown beside it on desktop.
- A document app cannot also be a spreadsheet or hold grid components in `layout`.
- Every component inside a document obeys the same dataset, access, PII, formatting, and scale checks as components in a grid app.

## Reading, editing, and presenting

A document opens for reading in **Reader** mode. Editors see the same Edit / Draft lifecycle as grid apps: turning editing on opens **Notebook** mode, and an app with an open draft opens directly in **Notebook** mode.

- **Notebook:** Write directly on the page without modal text boxes. Markdown shortcuts work as you type: `# `, `## `, and `### ` start headings, `- ` or `* ` starts a bulleted list, `1. ` starts a numbered list, `---` inserts a divider, and `**bold**`, `*italic*`, and `` `code` `` format inline (alongside Cmd/Ctrl+B/I/E and the selection formatting toolbar). Pressing Enter continues a list or starts a new blank paragraph (and pressing Enter on an empty list item exits the list); pressing Backspace at the start of a heading or list item turns it back into plain text, and on an empty paragraph removes it. Hovering or focusing a block reveals `+` (insert below) and a six-dot handle (drag to reorder, duplicate, delete, or toggle side commentary on a component block). Typing `/` opens the block menu, and typing `@` opens the inline live metric picker.
- **Reader:** A calm reading view with a section outline built from the document's headings and live interactive charts and filters, with no editing controls.
- **Present:** A focused presentation view that groups the document by its headings into slides, with next/previous controls and keyboard navigation (arrow keys and Escape).

## Adding data

Two paths bring live data into a document without a separate manual query builder:

- **From another app:** Browse existing apps the person can see, preview a chart, table, or KPI live, and copy it—along with its datasets and inputs—into the document as an independent live copy. Hovering the component (or opening its block menu) opens Dipper's hand-edit formatting controls tailored to that component kind.
- **Ask Dipper:** Describe what you want in words directly at an insertion point (`/` → **Ask Dipper**) or on an existing block (six-dot menu → **Ask Dipper**). Dipper receives the exact document position and targeted block or component, creates or modifies the block (a chart, table, KPI, or input-driven scenario with typed inputs and derived SQL) through `app.edit` in the shared draft, and Edit exposes only the hand-edit formatting controls relevant to that component.
- **Inline live metrics (`@`):** Type `@` in any paragraph, list item, or side commentary to search governed metrics and insert a live `{{metric:<dataset>:<measure>}}` value backed by a dataset in `app.datasets`. The number formats automatically, updates with the document's filters, and respects the viewer's access rules.

## Edits and drafts

Documents use the same shared app draft, Review, Undo, and Publish flow as grid apps. Every structural edit is a typed op on `app.edit`:

- `document.block.add`: Insert a block at a zero-based index, or append it.
- `document.block.update`: Change a block's fields (`text`, `aside`, or its `component`).
- `document.block.move`: Move a block to another index.
- `document.block.remove`: Remove a block by id.

Two more ops are recipes. `app.edit` works each out into the ops above, as the person, and the draft keeps only those, so the CLI, the chat, and the page make the same change:

- `component.copy`: Copy a chart, table, map, or KPI from another published app the person can see, with the datasets, inputs, and segments it reads. It works in a dashboard too.
- `document.metric.insert`: Put a metric's live value in a block's text, with the dataset and date input behind it. `{{metric}}` in the text says where.

Existing `dataset.*`, `input.*`, and `component.update` ops work on a document's datasets, inputs, and embedded components by id.
