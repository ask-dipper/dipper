// Setting up a source and its first schedule from Dipper Connectors' standard
// library (concept/connectors.md#the-standard-library). A preset needs its key, entered in a form
// whose value never reaches the agent (source-keys.ts), and its block in client.yaml, which Dipper
// commits as the person before Dagster loads it again.
import Type from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import {
  clientBlocks,
  type ClientBlocks,
  neededSettings,
  settingsForSourceAdd,
} from "../toolkit/client-yaml.ts";
import { hostsOf, keyStatus, noKeyForm } from "../sources/keys.ts";
import { readLibrary, unknownSource, type Preset } from "../toolkit/library.ts";
import { findKeyed, findPresetOrPipe } from "../pipes/keys.ts";
import { placementOf, type Placement } from "../toolkit/placement.ts";
import { AddedSource, Connection, KeyForm, SourceList } from "../sources/schemas.ts";
import { addSource } from "../sources/turn-on.ts";
import { sourcesOf } from "../sources/setup.ts";
import { sourceSubjects } from "../pipes/subjects.ts";
import { subjectIndex } from "../repo/subject.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

/** A source, or one of its connections. */
export const NamedSource = Type.Object(
  {
    source: Type.String({ description: "The source's name, as source.list gives it." }),
    connection: Type.Optional(Connection),
  },
  { additionalProperties: false },
);

const Properties = Type.Record(Type.String(), Type.Unknown());

/** Each named setting, with its description from Dipper Connectors' contract. */
function described(names: readonly string[], properties: unknown): Record<string, string> {
  const all = Value.Check(Properties, properties) ? properties : {};
  const Described = Type.Object({ description: Type.String() });
  return Object.fromEntries(
    names.map((name) => {
      const property = all[name];
      return [
        name,
        Value.Check(Described, property) ? property.description : "See Dipper Connectors' docs.",
      ];
    }),
  );
}

/** The part of a source's block that says what one of its tables takes. */
const ListsTables = Type.Object({
  properties: Type.Object({
    tables: Type.Object({ additionalProperties: Type.Object({ properties: Properties }) }),
  }),
});

/** Each setting one of the source's tables takes. Undefined for a source that lists none. */
function tableSettings({ block }: Preset): Record<string, string> | undefined {
  if (!Value.Check(ListsTables, block)) {
    return undefined;
  }
  const { properties } = block.properties.tables.additionalProperties;
  const names = Object.keys(properties).filter((name) => name !== "schedule");
  return described(names, properties);
}

/** A named source's connections in client.yaml, each with its key. */
async function connectionsOf(preset: Preset, settingsDir: string, blocks: ClientBlocks) {
  const names = blocks.namesUnder(["sources", preset.source]);
  return Promise.all(
    names.map(async (connection) => ({
      connection,
      key: await keyStatus(settingsDir, placementOf(preset, connection).file),
    })),
  );
}

/** The preset with the facts source.list shows. */
async function entryOf(preset: Preset, settingsDir: string, blocks: ClientBlocks) {
  const tableTakes = tableSettings(preset);
  const common = {
    source: preset.source,
    file: preset.file,
    form: preset.form !== undefined,
    cadences: [...preset.cadences],
    needs: neededSettings(preset),
    takes: described(settingsForSourceAdd(preset), preset.block?.["properties"]),
    ...(tableTakes === undefined ? {} : { tableTakes }),
  };
  if (preset.connections) {
    const connections = await connectionsOf(preset, settingsDir, blocks);
    return { ...common, added: connections.length > 0, key: { set: false }, connections };
  }
  return {
    ...common,
    added: blocks.has(["sources", preset.source]),
    key: await keyStatus(settingsDir, preset.file),
  };
}

export const sourceList = defineCommand({
  name: "source.list",
  description:
    "Lists the sources in Dipper's standard library, for developers: whether client.yaml turns each on, whether its key is set (never the key), and the cadences its schedule may take.",
  guidance:
    "Use when someone wants to add or connect a tool such as Klaviyo or Shopify, before anything else. " +
    "For Klaviyo form performance, segment growth or list sizes, offer klaviyo_audience only if listed. " +
    "It runs separately. Verify accounts:read, forms:read, segments:read and lists:read with the person before reusing the shared Klaviyo key. " +
    "Keep all existing permissions and options if replacing it through the form. Never ask for the key in chat. " +
    "Ask for a history start for form and segment reports. List sizes include profiles without marketing consent and start at the first observation, not the history start.",
  input: Type.Object({}, { additionalProperties: false }),
  output: SourceList,
  effects: "read",
  ...FOR_DEVELOPERS,
  run: async (_input, context) => {
    const setup = sourcesOf(context);
    const [presets, clientYaml] = await Promise.all([readLibrary(setup), readClientYaml(context)]);
    const blocks = clientBlocks(clientYaml);
    const entries = presets.map(async (each) => entryOf(each, setup.settingsDir, blocks));
    return { result: { sources: await Promise.all(entries) } };
  },
});

/** The source, or one of its connections, for someone who may set it up. */
async function placementFor(
  context: Context,
  source: string,
  connection: string | undefined,
  find = findPresetOrPipe,
): Promise<{ placement: Placement; all: Preset[] }> {
  const all = await readLibrary(sourcesOf(context));
  const preset = (await find(context, all, source)) ?? unknownSource(all, source);
  return { placement: placementOf(preset, connection), all };
}

export const sourceKeyForm = defineCommand({
  name: "source.key.form",
  description:
    "Shows the person a form for a source's key, for developers and admins. The form names the hosts the key goes to, and what they enter goes straight to Dipper Connectors' settings folder: never to you, the chat, or Dipper's storage. Returns the form's fields and whether a key is set, never a key.",
  guidance:
    "Use to get a source's key: never ask for a key, token, or password in the chat. The person fills in the form themselves.",
  input: NamedSource,
  output: KeyForm,
  effects: "read",
  ...FOR_DEVELOPERS,
  orAdmin: true,
  run: async ({ source, connection }, context) => {
    const { placement, all } = await placementFor(context, source, connection, findKeyed);
    const { form } = placement.preset;
    if (form === undefined) {
      throw new CommandError("invalid_input", noKeyForm(placement.file));
    }
    const shared = all
      .filter((each) => each.file === placement.preset.file)
      .map((each) => (connection === undefined ? each.source : placement.label));
    // A custom pipe's file is its own: no library source reads it.
    const sharing = shared.length === 0 ? [placement.label] : shared;
    const key = await keyStatus(sourcesOf(context).settingsDir, placement.file);
    const result = {
      source,
      ...(connection === undefined ? {} : { connection }),
      file: placement.file,
      sources: sharing,
      hosts: hostsOf(form),
      fields: form.fields,
      ...(form.setup === undefined ? {} : { setup: form.setup }),
      key,
    };
    return { result };
  },
});

export const sourceAdd = defineCommand({
  name: "source.add",
  description:
    "Turns a source from Dipper's standard library on, for developers: adds its block to client.yaml with its settings, its schedule (off until load.schedule switches it on), and history start, checked against the shape Dipper Connectors publishes for it, commits as you, and has Dagster load it again. Its key must be set first. Returns what it wrote and the new load.",
  guidance:
    "Use after source.list, once the person has saved the source's key in its form. Ask for the cadence and, for ads and reports, where history starts. Ask the person for each setting source.list says it needs, such as Loop Returns' shop_id, a BigQuery connection's project, dataset, and tables, or a Google Sheets connection's tabs: never guess one. If BILL is offered, ask for the first day of bill updates as historyStart and vendor_scope (vendor IDs); only use ALL after explicit agreement to account-wide reads. Only import raw cells with explicit consent to personal data. Ask for one exact xlsx_worksheet across all files, or, if listed, xlsx_by_vendor with an ordered list of exact titles per vendor ID or 'only' for single-sheet files. Where supported, confirm case-sensitive filename prefixes and sheets to skip unrelated files. Use 'active' only with those prefixes and explicit approval to read the saved active tab. Never choose both. For a source with named connections, ask what to call each one: a client with three VeraCore systems adds three connections, each with its own key. For a source with a lookup, such as Google Sheets, run source.table.options with the connection first and give each table the settings it returns for the title the person named; offer daily_snapshots: true on a tab whose past days they want to keep. For Klaviyo, only if source.list offers load_updated_profiles and the person wants profiles changed without a conversion, confirm the wider personal data and pass settings: { load_updated_profiles: true }. Otherwise leave it out for conversion profiles. For SQL replacement snapshots only (no keep_history: true), ask which columns and rows to load. Use columns and row_filter only if tableTakes offers them; never fall back to loading everything without asking. Once the source is on, source.table.add adds a table to it.",
  input: Type.Object(
    {
      ...NamedSource.properties,
      settings: Type.Optional(
        Type.Record(Type.String(), Type.Unknown(), {
          description:
            "Its other client.yaml settings, by name, as source.list's takes describes them, and each table's as its tableTakes does, such as { shop_id: 'gid://shopify/Shop/123' } for Loop Returns, or for BigQuery { project, dataset, billing_project, location, tables: { orders: { window_column: 'updated_at', primary_key: ['id'] } } }.",
        }),
      ),
      cadence: Type.Optional(
        Type.String({
          description: "How often its schedule runs: one of its cadences. Defaults to daily.",
        }),
      ),
      historyStart: Type.Optional(
        Type.String({
          description:
            "The first day of history to load, as YYYY-MM-DD, for a source that takes history_start.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: AddedSource,
  effects: "write",
  ...FOR_DEVELOPERS,
  run: async (input, context) => {
    const { placement, all } = await placementFor(context, input.source, input.connection);
    const result = await addSource(context, placement, input, async (text) => {
      const entries = await sourceSubjects(context, { text, presets: all });
      const find = subjectIndex(entries);
      return find({ kind: "source", name: placement.label })?.id;
    });
    return { result };
  },
});
