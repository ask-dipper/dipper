---
title: Trim older data from a source
for: developers
commands: [load.history, load.history.trim.preview, load.history.trim.apply, load.history.trim.status, load.history.trim.rebuild, run.get]
---

# Trim older data from a source

Sometimes you want less history. Perhaps your first two years on Shopify were
a different business, or a policy says you keep only three years of orders.
Trimming removes everything before a date you choose, from the source and from
the reports built on it, and keeps everything from that date on.

**Warning:** Trimming is permanent. Dipper can’t restore the rows it removes.
You preview before you delete, and the preview is worth reading closely.

**Who can do this:** Developers preview and confirm a trim. Before you confirm, talk to the people
who use the affected reports. They’ll lose year-over-year comparisons against
the removed period.

## Preview, then trim

1. Open **Data health** from your account menu, scroll to **Loads** and choose
   **History** beside the load. Under **Trim older data**, set **Keep from** to
   the first day you want to **keep** — to keep 2026 onwards, choose January 1,
   2026 — then choose **Preview trim**.
2. Read the preview closely. It shows the source, the time zone, the cutoff,
   how many rows would be removed and any warnings. Dipper also checks that
   rebuilding your reporting tables will clear their copies of those rows. Wait
   for both checks to finish. If you’re trimming several sources, each gets its
   own preview.
3. Make sure you know what the cutoff date means for this source.

   - **Shopify orders** are trimmed by order date, not by when they were last
     updated. An old order goes together with its refunds, even recent ones.
   - **Customers** whose earlier orders are gone may now count as new
     customers.
   - **Sessions, landing pages and inventory history** are trimmed by the day
     the report covers.

4. Only when the preview matches what you intend, choose **Delete before** the
   date shown. If you’re working in chat, Dipper likewise previews first and
   asks you to confirm as a separate step.
5. Afterwards, reopen **History**. There are two things to check: the receipt
   for the deletion, and the reporting build that follows it. Don’t rely on the
   reports until both show as finished. Dipper starts the build within a minute of the deletion
   finishing, while its web app is running.

## What a trim keeps and removes

A trim removes rows before the cutoff from the source’s tables and, after the
rebuild, from reports. Everything else stays: rows on or after the cutoff, your
metric definitions, access keys and schedules.

Copies in backups aren’t removed straight away. Backups and the warehouse’s
own snapshots keep to their usual retention period. If you’re trimming to meet
a deletion requirement, check that period with whoever hosts your workspace.

Not every source can be trimmed. Shopify products, current inventory and Google
Sheets can’t, even a Sheets tab that keeps daily copies.

## Troubleshooting

- **Dipper tells you to upgrade Pipelines before trimming.** Your loading
  service is too old to publish trim warnings for this source, so Dipper blocks
  trimming upfront. Ask whoever hosts your workspace to upgrade Pipelines first.
- **It says the deletion wasn’t verified.** Wait for the run to end, then choose
  **Preview trim again** for the saved cutoff. If that preview finds a receipt,
  the rows are already gone. Don’t confirm a second deletion.
- **The reporting build failed.** Choose **Retry reporting build**. This only
  rebuilds reports. It doesn’t delete anything again.
- **You trimmed too much.** Dipper can’t undo it. If the tool still keeps those
  days, you may be able to [load them again](load-history.md).
