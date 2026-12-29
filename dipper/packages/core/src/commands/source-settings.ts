// source.set and source.table.set (concept/connectors.md#changing-a-sources-settings): the settings
// in client.yaml of a source that is on, or of one table it lists. The commands are the same for
// every source: Dipper Connectors' contract says what each takes.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { changeSource, changeSourceTable } from "../sources/change-settings.ts";
import { Connection, SettingsChanged } from "../sources/schemas.ts";

const Settings = Type.Record(Type.String(), Type.Unknown(), {
  minProperties: 1,
  description: "Each setting's new value by name. null takes one out, where it isn't needed.",
});

const place = {
  source: Type.String({ description: "The source's name, as source.list gives it." }),
  connection: Type.Optional(Connection),
};

const FOR_DEVELOPERS = { role: "developer", mcp: "developer" } as const;

const HOW =
  "Checks the result against the shape Dipper Connectors publishes, commits client.yaml as you, and has Dagster read it again. If Dagster can't, Dipper puts the settings back. What is loaded already stays as it is.";

export const sourceSet = defineCommand({
  name: "source.set",
  description: `Changes settings of a source that is on, for developers, such as the project BigQuery bills, its per-query byte limit, or the customer metafields Shopify loads. ${HOW} A setting that says which data loads, such as a store or a dataset, changes only while nothing is loaded. history_start only moves later here: load.history.extend moves it earlier where load.history says canExtend, and otherwise the source is started over. schedule gives a source its first schedule, such as { refresh: 'daily' }, one of its cadences in source.list. It arrives off, until load.schedule switches it on, and is every tab's without its own. load.schedule.apply changes one it has. Tables have commands of their own.`,
  guidance:
    "Use when a developer asks to change a source that is on. source.list's takes says what each setting is: never guess a value. Say what it is now and ask. For BigQuery, only offer maximum_bytes_billed when listed. Confirm the positive whole number of bytes per query, including key scans and checks, not a daily budget. For BILL, confirm account-wide access before setting vendor_scope to ALL and explicit consent to raw personal data before setting xlsx_worksheet or xlsx_by_vendor. For the latter, confirm each vendor ID and its ordered list of exact titles or 'only' for single-sheet files. If the schema allows a filename filter, confirm case-sensitive prefixes and sheets. Use 'active' only with those prefixes and explicit approval to read the saved active tab. Never choose both settings. For a source load.list gives a firstSchedule, schedule takes one of the cadences there. When it's refused because rows are loaded, say so and offer the commands it names, never a hand edit.",
  input: Type.Object({ ...place, settings: Settings }, { additionalProperties: false }),
  output: Type.Object({
    source: Type.String(),
    connection: Type.Optional(Connection),
    ...SettingsChanged.properties,
  }),
  effects: "write",
  ...FOR_DEVELOPERS,
  example: { source: "shopify_customers", settings: { collect_tax_id: false } },
  run: async ({ settings, ...at }, context) => ({
    result: { ...at, ...(await changeSource(context, at, settings)) },
  }),
});

export const sourceTableSet = defineCommand({
  name: "source.table.set",
  description: `Changes settings of one table a source lists, for developers, such as a Google Sheets tab's header_row or exclude_columns, or whether a BigQuery table's deleted rows go. ${HOW} A setting that says how the table's rows are kept, such as its primary_key, snapshot columns or row_filter, changes only while the table isn't loaded. A tab's spreadsheet, tab, and daily_snapshots stay as they were when it was added.`,
  guidance:
    "Use when a developer asks to change how one table of a source loads. source.list's tableTakes describes the settings. Say what it is now and ask. Where required_column is offered, ask which column must have at least one value. Use its exact heading before renaming, not one in exclude_columns. Recommend a column people fill in, not a checkbox or a formula. It does not filter rows. For how often it loads, use load.schedule.preview.",
  input: Type.Object(
    {
      ...place,
      table: Type.String({ description: "The raw table's name, as client.yaml lists it." }),
      settings: Settings,
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    source: Type.String(),
    connection: Type.Optional(Connection),
    table: Type.String(),
    ...SettingsChanged.properties,
  }),
  effects: "write",
  ...FOR_DEVELOPERS,
  example: {
    source: "google_sheets",
    connection: "catalog",
    table: "prices",
    settings: { header_row: 2 },
  },
  run: async ({ settings, ...at }, context) => ({
    result: { ...at, ...(await changeSourceTable(context, at, settings)) },
  }),
});
