---
title: Connect a tool
for: developers
commands: [source.list, source.tables, source.key.list, source.key.form, source.key.check, source.add, source.remove, source.table.options, source.table.key.check, source.table.add, source.table.remove, source.table.data.remove, source.set, source.table.set, source.connection.name.set]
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

**Who can do this:** Developers can check which sources are available,
enter access keys and turn sources on. Admins can enter, replace and remove
access keys too, whatever their role.

Both do it on the same page in **Settings**, which has two names. Developers see it as
**Keys to your tools**. For admins, that is a part of **AI and API keys**.

## Turn on a connector

1. Ask Dipper whether the tool has what you need.

   > Does Shopify give us order tags? Which table are they in?

   If the tool isn’t in the library, you can [build a connector](build-a-connector.md).
   For a spreadsheet, see [Connect Google Sheets](google-sheets.md).
2. Give Dipper access. Most tools need an access key, which you create in that
   tool’s admin settings. Ask Dipper to open the key form for that tool.
   The form shows which addresses the key will be sent to. Check them,
   then enter the key. You can also do this without chat, under **Keys to your
   tools** in **Settings**: choose **Add key**, then **Loading data**, and pick a
   ready-made connector. **Enter keys only in a form, never in a chat message.**
3. Turn on the data you want. Under **Keys to your tools**, a developer
   chooses **Turn on** beside the saved key, picks what to load and the first day
   of history, then chooses **Turn on and load**. To add more later, open the
   key’s menu and choose **Turn on more data**. You can also ask in chat: Dipper asks for the settings this tool
   needs, such as your shop ID, and shows how often the source can refresh.
   Check the settings and confirm.
4. Check the result of the first load. A source turned on in chat hasn’t
   fetched anything yet, so [load the data](load-data.md) first. Then [switch on a schedule](schedules.md) so it
   stays current.

## Connect Shopify

A new store connects through an app you make in Shopify’s Dev Dashboard. If
Dipper’s Shopify key form doesn’t ask for a client ID, ask your host to upgrade
Dipper Connectors first.

Under **Keys to your tools** in **Settings**, choose **Add key**, then **Loading data**, then
Shopify. Dipper asks what you want to load, then takes you through the app one step
at a time, with the exact permissions to copy. At the end, **Test connection** signs
in to your store and says what to fix if something is missing. A developer can then
load the data from the same page.

These are the steps it takes you through:

1. In the [Dev Dashboard](https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard),
   open the organization that owns your store and create an app there.
2. Choose the [read permissions](https://github.com/ask-dipper/dipper/blob/main/connectors/packages/ingestion/docs/credentials/shopify.md#scopes)
   for the data you want. Leave out `read_all_orders` for now, since Shopify
   refuses it while you create an app.
3. If you want orders, create a second version of the app. Use the same
   permissions plus `read_all_orders`, then release it.
4. For orders, customers or reports such as sessions, open the app’s **Settings →
   Access requests**. Under **Protected customer data access**, choose **Manage**,
   select the customer data with its name, email, phone and address fields, and
   choose **Request access**. Shopify grants it right away.
5. Install the app on your store. If you had already installed it, approve the
   new permissions in your Shopify admin.
6. Enter the store’s
   `myshopify.com` address and the client ID and client secret from the app’s
   settings, then test the connection. If you use the plain key form instead,
   leave the Admin API access token empty.

Dipper Connectors renews the app’s access by itself. If your store already has
a custom app made in the Shopify admin before 2026, enter only that app’s
Admin API access token instead.

## Connect RetailNext

Ask Dipper to add RetailNext. If it isn't in `source.list`, ask your host to
upgrade Dipper Connectors first. In the key form, enter the subscription
label, check the address ending in `.api.retailnext.net` and enter both
halves of the system access token. Use one IANA time zone matching all
active stores and one daily opening and closing time, on the half hour.
Choose hours outside repeated clock times when daylight saving ends.

Choose the first history day in your reporting time zone. The traffic
table gives you UTC times and the store's local date. Check inbound and
outbound validity separately: an incomplete reading isn't a zero.

## Connect Northbeam journey reports

Ask for **Northbeam touchpoints** (`northbeam_touchpoints`) for customer journey CSV
files in Google Cloud Storage. The **Northbeam** API connector loads ad performance
instead. If only that connector appears, ask your host to upgrade Dipper Connectors.

In the key form enter the bucket name, the report folder ending in `/` (or
`touchpoints-report-` at the bucket root), and the JSON key of a Google service
account that can list and read the objects. Confirm the addresses
`oauth2.googleapis.com` and `storage.googleapis.com`.

Choose a first reporting day with files for every finished UTC day it touches.
The date in the filename counts, not the purchase date. If an export is missing,
restore it and reload those days. Dipper keeps repeated touches and every
attribution model. An absent report for today doesn't count as a finished day.

## Connect Postscript exports

For Parquet files delivered by Prequel, ask for **Postscript Prequel**, not the
Postscript API. If Dipper doesn't list it, upgrade Dipper Connectors first.
In the key form, enter the dedicated Google Cloud Storage bucket, optional
export folder and a service account key with list and read access. Leave
private fields blank unless approved to load contacts, tags and message content.

Ask to load history by UTC **delivery date**. A day can have several deliveries.
Replay late deliveries, even when their records are older. Don't treat a missing
subscriber as permission to send. Change the export or privacy choice only
after removing the old source and its data, then reload history.

## Connect BILL accounts payable

Check that your library lists BILL. If not, upgrade the library first. Enter
the production organization ID, developer key and dedicated read-only user's
login in the key form, never in chat. This connector needs a BILL organization
that supports developer-key login.

Ask Dipper to connect BILL for specific vendor IDs and give the first day
of bill updates you need. Give `vendor_scope` as
comma-separated IDs without spaces. Choose `ALL` only if you want the whole
account. Dipper loads vendor IDs, bills and document metadata, not names or
file contents.

**Warning:** To import raw cells, also give `xlsx_worksheet` as the exact,
non-sensitive title of a visible worksheet in every selected XLSX. Its cells
can contain personal data. Restrict access first. A missing worksheet or
unreadable file stops the load. Previously loaded rows stay until replaced or
removed. Ask Dipper before changing scope: it may require removing the old data.

## Reload a changed BILL document

[Load history](load-history.md) first, then run a regular load. History reads
one day of bill updates per run. A document edit alone may not update its
bill. To recover an older document, find the bill’s **last update** in BILL,
not the invoice date or upload date. Convert it to your reporting time zone.
In **Data health → Loads → History** for BILL, select that day as both ends,
choose to reload already loaded days, check the preview and start the load.
Extend history first if that day is before your current start. Run a regular
load afterwards. If the bill changed again, use its new update day.

## Choose sensitive fields for Extensiv

By default, Dipper skips recipient names and billing labels. A developer can
ask to collect the recipient and company names on orders, the labels on
individual billing charges, or both. Name the connection and ask only for
the fields approved for it. Labels may contain tracking numbers or other
personal details. Don’t paste examples into chat.

Turning either option off stops collection on future reads. It doesn’t erase
old rows. Reloading a period clears those fields on orders returned again,
but not on orders that have disappeared from Extensiv.

## Choose which Klaviyo profiles to load

By default, Dipper loads profiles linked to conversions, usually orders. To
include people who change their consent without ordering, ask before the first load:

> Connect Klaviyo and load every profile updated since January 1, including people who never ordered.

This brings in more people’s personal data. You get each profile’s latest
details and consent, not a record of every change. Events and attribution
stay the same. The option is `load_updated_profiles` in `source.list`. If it
isn’t listed, upgrade Dipper Connectors first.

Turning a source off leaves its data behind. Reconnect with the same choice.
If the choice differs, the load stops before it writes anything, even rows
waiting from a failed run. Ask Dipper to turn the source off (`source.remove`)
and reconnect with the original choice (`source.add`). Keep the data.

## Track Klaviyo audience changes

Ask Dipper to check for `klaviyo_audience`. This optional source runs separately
from the usual Klaviyo load. If it isn't listed, ask your host to upgrade
Dipper Connectors first.

Check the shared key in Klaviyo for read access to accounts, forms, segments
and lists. An older key may not include forms. If you need to replace it,
keep the same account, all existing permissions and the settings in the key
form. You don't need to turn on profile or membership loads.

Choose a daily refresh and tell Dipper how far back to load form performance
and segment changes. Both use the Klaviyo account’s day. Segment data starts
June 1, 2023. List sizes are different: each refresh records the current
count, including profiles without marketing consent. You get the last
observation per list per UTC day, not past counts for days you missed.

## Connect your own warehouse

BigQuery and Snowflake work a little differently, because you choose which
tables to bring in. Name the connection and each table. To add one later, ask
“Also load the returns table from the warehouse connection.” You can stop
loading one table without affecting the others. Stopping a table keeps the rows
already loaded. [Deleting them](remove-a-source.md) is a separate step.

Some tables load only the rows from recent days, and Dipper matches them to the
rows it already has by the table’s **key**, the columns that name one row. If
the key misses a column, separate rows are merged into one and the load still
succeeds. Before the first load, ask “Is order and line enough to name a row in
shipments? Check the first week of November.” Dipper counts the rows that share
a key and shows no row’s values. It asks first, because BigQuery or Snowflake
bills for the read. A clean result covers only the days you checked.

## Where settings and keys are kept

Dipper records the source’s settings, under your name, in `client.yaml`, the
file that describes your workspace’s data setup. The source’s schedule is
created switched off.

The key is stored separately and never appears in that file. Afterwards, Dipper
shows whether a key is set, who set it and when. It never shows the key itself.

## Change a source’s settings

Ask Dipper in chat, such as “read the prices tab from row 3” or “bill BigQuery
to our new project.” It asks you to confirm, and the next load uses the change.
A setting that says which data loads, such as the store or the dataset, can only
change while nothing is loaded: Dipper says how to start the source over.

For BigQuery, try “Limit each query on our exports connection to 1,000,000,000
bytes.” If the connection supports `maximum_bytes_billed`, Dipper can set,
change or remove it without clearing tables. BigQuery refuses a query it
estimates would exceed the limit. Each table read, key scan and key check
gets its own limit. It’s not a daily budget.

For VeraCore, ask “include warehouse balances and open backorders whenever
you refresh orders for east.” Name the connection and confirm the warehouse
allows frequent reports. Dipper sets `refresh_stock_reports` for that
connection. This adds two full reports to each refresh faster than daily.
It keeps the last balance reading for each day and the current backorders.
Ask to take the reports off those refreshes to return to the daily audit.

If a connection’s name is a code, give it one people know: “Call our VeraCore
connection east East Warehouse.” You can also choose **Rename connection…** in
its menu under **Keys to your tools** in Settings. Only what Dipper shows
changes. Nothing loads again, and commands still use the connection’s own name.

## Troubleshooting

- **Dipper says a key is missing.** Fill in the form before you turn the source
  on.
- **The first load finishes with no rows.** The source’s start date may be in
  the future. For a source that stores data one day at a time,
  [move its start earlier](load-history.md). For any other, ask Dipper to start
  it over: turn it off, delete what it loaded, and turn it on again with an
  earlier date.
- **Dipper Connectors needs an update.** Dipper’s source and load
  commands need a newer version of the loading service. Ask whoever hosts your
  workspace to update it. Your queries and apps still work.
- **You want to back out.** [Turn off or remove the source](remove-a-source.md).
  Turning it off keeps your data and the key.
