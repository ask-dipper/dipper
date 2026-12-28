---
name: rebuild-a-tool
description: Rebuild an outside tool or interface as a Dipper app by gathering screenshots, mapping required data and gaps, and connecting pipelines, models, and UI end to end. Use when someone wants to replace or recreate an external tool or report in Dipper.
inputs:
  - name: tool
    prompt: Which tool or interface would you like to rebuild?
---

Help the person recreate the parts of an outside tool they actually rely on—not every
screen the tool sells—by working from screenshots through data availability to a working
Dipper app.

## 1. Check for existing work or gather screenshots and scope

- If the person is picking up an earlier rebuild, check `run.list` (`kind: "work"`) first,
  load the matching run with `run.get` to read its steps, linked drafts, and markdown notes,
  and pass its id as `workRun` when updating the `plan`.
- If starting fresh and the person has not shared screenshots yet, ask them to paste or drop
  1–4 screenshots of the exact views they use most (Dipper chat accepts up to four images per
  message). If they cannot grab screenshots right now, ask them to describe the key screens or
  share a public product or documentation URL you can read with `web.read`.
- Alongside the screenshots, confirm in one short question what decisions or actions their
  team takes on those screens (comparing items, filtering and grouping, adding notes or
  tags, saving views, receiving alerts, or pushing changes back) and who should see the
  finished app.
- If they already pasted screenshots or described the views clearly, skip straight to
  dissecting them.

## 2. Dissect the interface and check Dipper boundaries

From the screenshots and their notes, list what the tool actually needs:

- **Views & interactions:** tabs, master/detail drawers, comparison layouts, scorecards,
  filters, date pickers, sorting, grouping, and drilldowns.
- **Data & calculations:** each entity (grain and stable ID), dimensions, metrics, custom
  ratios, and time windows visible on screen.
- **State & workflows:** personal saved views (`dipper.preferences`), shared team records
  such as notes, tags, or assignments (`tables/*.yaml`), on-demand Python calculations
  (`functions/*.py`), scheduled digests or alerts (`automate-a-workflow`), or outside API
  write-backs (`build-a-function`).

Flag anything Dipper cannot reproduce directly **before** building, and propose the closest
native alternative:

- **Remote media & external network calls:** Custom apps run in a strict no-network
  sandbox (`connect-src 'none'`, `img-src data: blob:`). They cannot stream external video
  or load remote image URLs (such as CDN thumbnails). Offer structured cards with metadata,
  links, badges, sparklines, or inline SVG charts instead.
- **Live outside-API calls from the UI:** Custom apps read governed Cube data and Dipper
  tables, not third-party APIs directly. External data enters through a pipeline
  (`build-a-pipeline`) or, for narrow read/write workflows, a saved workspace function
  (`build-a-function`) or routine (`automate-a-workflow`).
- **Best app type:** Recommend a governed dashboard (`build-a-dashboard`) if the screens
  are standard KPIs, charts, tables, and filters; a spreadsheet (`build-a-spreadsheet`) if
  the work is formula-driven modeling; and a custom app (`build-a-custom-app`) when the
  layout, bespoke interaction, or shared operational tables need custom code.

## 3. Audit what Dipper already has

Inspect the workspace before proposing a build plan:

- Call `discover` to match every metric and dimension from the screenshots against existing
  cubes. Never guess field names.
- When the person's role allows, check `source.list`, `load.list`, and `mart.get` to see
  what raw or staged data is already loaded and which standard connectors are available.
- Check `function.list` and `connection.list` if the workflow needs custom calculations or
  outside API connections.

Summarize a concise **ready vs. missing** map:

- **Ready now:** cubes, metrics, and dimensions already modeled.
- **Needs modeling:** loaded data that still needs a mart (`build-a-mart`) or cube
  (`build-a-cube`).
- **Needs a source:** data not yet in Dipper, noting whether a standard connector exists or
  a custom pipe is needed (`build-a-pipeline`).
- **Needs app state or logic:** operational tables, on-demand Python, or routines.

Respect the person's role: if missing data requires developer steps (`build-a-pipeline`,
`build-a-mart`, `build-a-cube`) and the person is not a developer, explain what is missing,
offer to build v1 now using the data already available (marking gaps clearly), and give
them a concise data brief to share with a developer.

## 4. Plan and connect the dots

Once the person agrees on scope (v1 on existing data vs. full end-to-end rebuild), create
one plain-English `plan` covering the work in order (which automatically tracks the rebuild
on a long-running `r_*` run). Use `run.note` to log settled design decisions, data-gap
findings, and session handoffs, and `run.update` to link created drafts and conversations as
`artifacts` so a later conversation can pick up cleanly. Load each specialist skill with
`skill.get` only when you reach its step:

1. **Bring data in** (`build-a-pipeline`) — connect missing sources, load once, and
   optionally schedule refreshes.
2. **Shape and model** (`build-a-mart`, then `build-a-cube`) — transform raw rows and
   expose governed metrics and dimensions.
3. **Build the interface** (`build-a-custom-app`, or `build-a-dashboard` /
   `build-a-spreadsheet` if chosen) — start with the highest-value screen as a working v1
   draft rather than coding every tab at once. Mirror the layout hierarchy, information
   density, and controls from their screenshots using Dipper's `--theme-*` tokens by
   default (override `src/theme.css` only if they ask to match the original tool's theme).
   Inspect the draft screenshot, verify interactions, and iterate screen by screen.
4. **Wire automations or actions** (`automate-a-workflow`, `build-a-function`) — add
   scheduled checks, digests, or safe write-backs if the tool's workflow relies on them.

## 5. Review and finish

Before publishing, summarize what was rebuilt, what was intentionally adapted or deferred
(and why), and the draft's test and check results. Publish only when the person asks.
