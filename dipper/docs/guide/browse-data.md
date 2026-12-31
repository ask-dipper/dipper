---
title: Explore tables and lineage on the Data page
for: developers
commands: [cube.list, cube.change, cube.review, query.run, mart.list, mart.get, mart.sql, mart.rows, source.tables, source.raw.look, lineage.get, lineage.builds, draft.preview, draft.publish, draft.undo, draft.discard]
---

# Explore tables and lineage on the Data page

Before you define a new metric or track down why a number looks off, you often
want to see the actual rows and how tables connect. The **Data** page lets you
inspect sample rows, column definitions, SQL and end-to-end lineage across your
stack — from raw data arriving from Shopify all the way to published cubes and
dashboards.

**Who can do this:** Developers see every layer (**Cubes**, **Models**,
**Staging**, **Raw tables**) plus **Lineage**, and can pick cube icons and
review drafts here. People with the
[warehouse scope](access.md#let-an-analyst-query-the-warehouse) see the same
layers and can’t change anything. Other workspace admins can also open **Data**
from the account menu, where they see **Cubes** and cube-access drafts only.
Nobody else sees the Data page.

## Browse a cube’s rows and columns

1. Open your account menu in the top right corner and choose **Data**. It opens on **Cubes**.
2. Click the cube title in the heading to switch cubes, or search by cube or
   column name.
3. Inspect the sample rows. Dipper loads 50 rows at a time — never the whole
   table — and automatically filters dated cubes to the **last 30 days** newest
   first so opening a cube stays fast.
4. Narrow the sample with **Filter** (pick a saved segment, or set a column rule
   such as `Sales channel is web`), or click any column heading to read its
   definition and sort the sample.
5. Choose the **columns** button on the right to browse every metric, calculated
   metric, dimension, segment and join defined on the cube. Hover over any
   truncated cell to read or copy the full value.

To change a cube’s icon, click its icon tile beside the heading and pick a new
one — that saves immediately.

## Inspect models, staging and raw tables

Developers and people with the warehouse scope see a layer bar above the table to step beneath the cubes:

- **Models:** Your workspace’s [reporting tables](shape-tables.md). Switch
  between **columns**, **rows** (first 50 warehouse rows), **SQL** and
  **lineage**. Below the title, **Built from** and **Used by** chips jump
  directly to upstream tables or downstream cubes. If a removed model still has
  a leftover table, **Clean up removed model…** appears here too, for developers.
- **Staging:** Your staging and intermediate models plus the cleaned tables
  Dipper Connectors provides for each connected source.
- **Raw tables:** The exact rows a source load wrote before any cleaning. Switch
  between **rows**, **columns** and **lineage**, or pick another table or load
  from the heading.

Note that **Models**, **Staging** and **Raw tables** read directly from the
warehouse, so their sample rows include personal data unmasked. **Cubes** always
respect your groups and scopes, leaving out restricted columns and cubes without
naming them.

## Trace lineage and review drafts

- **Explore lineage:** On any layer, switch the view toggle to **lineage** to
  map how Raw tables, Staging, Intermediate, Models, Cubes, Apps, Alerts and
  Home connect. Toggle **Connected only** vs. **Whole stack**, search with
  **Filter connected items…** (**Filter the whole stack…** in the wider view),
  or pick **Freshness** to highlight stale or
  failed sources and everything downstream of them. Click any node to open its
  bottom inspector, then choose **Focus here** to recenter the map on it.
- **See when tables refresh and how long they take:** On **lineage**, pick
  **Refresh** for each load’s schedule and when each model was last built, or
  **Execution time** for how long its builds took. Click a model to see its
  loads and builds on one time line, and click a build for why it ran and which
  loads it was the first to include. Model time adds up builds that ran side by
  side, so it can be longer than the time on the clock.
- **Ask which tables were rebuilt:** Ask in chat which models ran today, how
  long one takes, or why one was rebuilt. Dipper answers from what each build
  recorded, back to seven days, and says so when a build recorded nothing.
- **Review a cube’s columns:** When Dipper says nobody has reviewed a column, tell
  it in chat whether the column holds personal details. It saves a review of the
  cube’s columns, which shows here as a draft: each column, whether it is
  personal data, and how many rows have a value.
- **Publish or discard drafts:** Cubes or models with unpublished drafts show a
  draft badge and amber dot in the picker. Open a draft right on the page to
  read its preview, then choose **Publish** or **Discard** without leaving Data.

## Troubleshooting

- **Models or Staging doesn’t appear in the layer bar.** Dipper hides empty
  layers until your workspace has at least one model in them (for example,
  before you’ve [shaped your first reporting table](shape-tables.md)).
- **Lineage says Dagster is off or unavailable.** Dipper still draws file-based
  lineage across your models, cubes and apps, while raw-to-staging links stay
  hidden until Dagster is connected.
- **Lineage says load health is hidden.** Dipper couldn’t read your loads, so
  it doesn’t mark any source as failed or stale. The notice says why, such as
  a version of Dipper Connectors that needs an upgrade.
- **Dipper can’t say which models were built.** Your workspace runs a version of
  Dipper Connectors from before builds recorded it, or the build was stopped
  partway. Builds after an upgrade are recorded; earlier ones stay unknown.
- **A calculated metric has no column in Cubes rows.** Ratios, averages and
  unique counts can’t be calculated on a single row, so Dipper lists them under
  the **columns** panel instead. Use chat or an app to see their totals.
