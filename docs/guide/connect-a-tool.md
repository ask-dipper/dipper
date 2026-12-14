---
title: Connect a tool
for: developers
commands: [source.list, source.tables, connector.get, source.key.form, source.add, source.table.options, source.table.estimate, source.table.add, source.table.remove, source.table.data.remove]
---

# Connect a tool

Dipper can only report on data it has. Connecting a tool, such as Shopify,
Klaviyo or Google Ads, tells Dipper to start copying that tool’s data into your
**warehouse**, the database your reports read from. Dipper has a library of
ready-made connectors, and you can see exactly what each one provides before
you turn it on.

Getting from a tool to a number on a dashboard takes a few stages. This page
covers the first. [How Dipper builds a pipeline](how-dipper-builds-a-pipeline.md)
shows all of them.

**Who can do this:** Anyone can browse connectors in [Discover](discover.md). Entering an access key
and turning a source on takes a developer.

## Turn on a connector

1. Find the connector. Open **Discover → Connectors**, or ask Dipper whether
   the tool has what you need:

   > Does Shopify give us order tags? Which table are they in?

   If the tool isn’t in the library, you can [build a connector](build-a-connector.md).
   For a spreadsheet, see [Connect Google Sheets](google-sheets.md).
2. Give Dipper access. Most tools need an access key, which you create in that
   tool’s admin settings. Choose **Add key** on the connector, or ask Dipper for
   the form. The form shows which addresses the key will be sent to. Check them,
   then enter the key. **Enter keys only in this form, never in a chat message.**
3. Choose **Turn on**. Dipper asks for the settings this tool needs, such as
   your shop ID, and shows how often the source can refresh. Check them and
   confirm.
4. Turning a source on doesn’t fetch anything yet. [Load the data](load-data.md)
   once and check the result. Then [switch on a schedule](schedules.md) so it
   stays current.

## Connect your own warehouse

BigQuery and Snowflake work a little differently, because you choose which
tables to bring in. Name the connection and each table. To add one later, ask
“Also load the returns table from the warehouse connection.” You can stop
loading one table without affecting the others. Stopping a table keeps the rows
already loaded. [Deleting them](remove-a-source.md) is a separate step.

For a BigQuery table already on a connection, you can check scan size before
loading rows: ask “How much data would reading orders from retail last week
scan?” Dipper asks BigQuery to estimate the read without loading rows, including
any separate deletion check (which reads keys across all dates, so a shorter
period can scan just as much data). The upper bound is an estimate, not a bill.
If an estimate is still waiting, give Dipper its run ID to check progress rather
than starting another.

## Where settings and keys are kept

Dipper records the source’s settings, under your name, in `client.yaml`, the
file that describes your workspace’s data setup. The source’s schedule is
created switched off.

The key is stored separately and never appears in that file. Afterwards, Dipper
shows whether a key is set, who set it and when. It never shows the key itself.

## Troubleshooting

- **Dipper says a key is missing.** Fill in the form before you turn the source
  on.
- **The first load finishes with no rows.** The source’s start date may be in
  the future. Moving a start date later needs whoever hosts your workspace.
  To go earlier, [extend the history](load-history.md).
- **You’re told to upgrade Pipelines first.** The connector needs a newer
  version of the loading service. Ask whoever hosts your workspace to update it.
- **You want to back out.** [Turn off or remove the source](remove-a-source.md).
  Turning it off keeps your data and the key.
