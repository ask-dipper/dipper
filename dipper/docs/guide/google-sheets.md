---
title: Connect Google Sheets
for: developers
commands: [source.list, source.key.form, source.add, source.table.options, source.table.add, source.table.set, source.table.remove, source.table.data.remove, source.remove]
---

# Connect Google Sheets

Not all your data lives in an app. Product costs, sales targets and supplier
lead times often sit in a spreadsheet. Connect it, and each tab you choose
becomes a table Dipper can report on, next to your Shopify data. You could
then compare actual sales with the targets your team keeps in a sheet.

**Who can do this:** A developer sets up the connection. Someone with permission to share the
spreadsheet has to share it with the connection’s Google account.

## Connect a spreadsheet

1. Pick a short name for the connection, such as *catalog*. Each connection has
   its own Google key and its own set of tabs. Ask Dipper for the key form and
   [enter the key there](connect-a-tool.md). Don’t paste it into chat.
2. In Google Sheets, share the spreadsheet with that connection’s Google
   account, the same way you’d share it with a colleague.
3. Tell Dipper the connection name, the spreadsheet’s link and which tabs you
   want:

   > Connect Google Sheets as catalog. From this spreadsheet, load Products
   > as products. Keep a daily copy so we can compare stock levels.

4. Review the tabs and the table name each one gets. Then make one decision
   that’s hard to change later:

   - **Replace** (the default): each load overwrites the table with the tab’s
     current contents. Right for reference data like targets.
   - **Daily snapshots:** each load keeps a dated copy, so you can see how the
     tab looked on any past day. Right for stock levels.

   To switch a tab between these later, you have to add it again as a new table.
5. [Start a load](load-data.md) and check the rows arrived.

To add another tab later, ask “Also load the Prices tab of this spreadsheet
into catalog as prices.”

Daily snapshots copy the whole tab every day. If you only want to know when
a particular product’s price changed, [track changes to a row](snapshots.md)
instead. That needs a unique ID for each product.

## Protect a tab from being cleared

If a tab should never be empty, tell Dipper which column to check:

> For the products tab in catalog, keep the last good copy if the Product code column is blank.

Choose a column people fill in, such as a product code. Give its exact
heading in the sheet, before renaming. Dipper must load that column, so
don’t choose one you’ve asked it to leave out.

If the heading is missing or the column has only blanks or common formula
errors like `#REF!`, the load stops. Your previous rows stay in place.
Fix the sheet and run the load again.

One value is enough. A zero or an unchecked box counts, so avoid checkboxes
and formulas that fill empty rows. Dipper still loads rows without a code.
This won’t catch a partly cleared tab. To allow an empty tab again, ask
Dipper to remove the requirement. If Dipper doesn’t offer this setting,
update both Dipper and Dipper Connectors.

## Renaming, scheduling and stopping tabs

Dipper identifies a tab by its ID, the number after `gid=` in the tab’s link,
so renaming the tab in Google won’t break the load. Renaming or deleting
a column heading can still break reports that use it.

Each tab can have its own [refresh schedule](schedules.md).

To stop one tab, ask “Stop loading the prices tab.” The rows already loaded
stay. To stop the last remaining tab, [turn off the connection](remove-a-source.md).

## Troubleshooting

- **Dipper can’t list the tabs.** The spreadsheet probably isn’t shared with the
  connection’s Google account. Check the address you shared it with.
- **The table name is taken.** Choose another. If the name belongs to a tab you
  stopped loading, you can ask Dipper to delete that old table’s rows, but only
  if nobody needs them. That can’t be undone.
- **A tab won’t stop.** A table or snapshot still reads it, or one of its loads
  is waiting or running. Dipper tells you which.
