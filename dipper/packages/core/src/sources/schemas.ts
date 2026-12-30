// What source.* commands take and return, kept apart from the code that reads files so the browser
// can draw a key form (concept/connectors.md#the-key).
import Type, { type Static } from "typebox";
import { Load } from "../loads/runner.ts";
import { LoadRun } from "../loads/run.ts";
import { KeyField } from "../toolkit/key-field.ts";
import { readField, SetupGuide } from "../toolkit/setup-guide.ts";

/** Whether a source's key is set, without its value. */
export const KeyStatus = Type.Object({
  set: Type.Boolean({ description: "Whether the settings file is there." }),
  setBy: Type.Optional(Type.String({ description: "Who entered it in Dipper." })),
  setAt: Type.Optional(Type.String({ description: "When, as an ISO instant." })),
  hosts: Type.Optional(
    Type.Array(Type.String(), { description: "The hosts they confirmed it goes to." }),
  ),
});

export const Connection = Type.String({
  description:
    "For a source with named connections, such as BigQuery, VeraCore, or Google Sheets: the connection's name, lowercase, such as vendor. Each BigQuery dataset, VeraCore system, or group of Sheets tabs is its own connection. Its tables load into raw_<connection>.",
});

const SourceEntry = Type.Object({
  source: Type.String({ description: "The source's name, which source.add takes." }),
  file: Type.String({
    description:
      "Its settings file in Dipper Connectors' settings folder. bigquery_<connection>.json: one per named connection.",
  }),
  form: Type.Boolean({
    description: "Whether its key is entered in Dipper's form. False: an operator writes it.",
  }),
  added: Type.Boolean({ description: "Whether client.yaml turns it on." }),
  key: KeyStatus,
  cadences: Type.Array(Type.String(), {
    description: "The cadences its schedule may take, fastest first. Empty: it runs by hand.",
  }),
  needs: Type.Array(Type.String(), {
    description:
      "client.yaml settings source.add must be given: history_start as historyStart, the rest in settings.",
  }),
  takes: Type.Record(Type.String(), Type.String(), {
    description:
      "Each setting source.add takes in settings, with what it holds. Empty: only the schedule and history start.",
  }),
  tableTakes: Type.Optional(
    Type.Record(Type.String(), Type.String(), {
      description:
        "For a source that lists its tables: each setting one table takes, with what it holds. Where a table can have its own schedule, load.schedule.apply sets it.",
    }),
  ),
  connections: Type.Optional(
    Type.Array(Type.Object({ connection: Type.String(), key: KeyStatus }), {
      description:
        "For a source with named connections: those client.yaml lists, each with its key.",
    }),
  ),
});

export const SourceList = Type.Object({ sources: Type.Array(SourceEntry) });

/** One key, by its settings file, with what reads it. */
const SourceKey = Type.Object({
  source: Type.String({
    description: "The name the source.key commands take: a library source's, or a custom pipe's.",
  }),
  connection: Type.Optional(Connection),
  connection_name: Type.Optional(
    Type.String({
      description:
        "What people call the connection, where source.connection.name.set has named it.",
    }),
  ),
  label: Type.String({ description: "What people call it, such as Shopify or BigQuery Vendor." }),
  source_label: Type.String({
    description: "The source's own label without the connection, such as BigQuery.",
  }),
  file: Type.String({ description: "The settings file the key is in." }),
  sources: Type.Array(Type.String(), {
    description:
      "The sources that read the file: those client.yaml turns on, or every one that could when none is on.",
  }),
  form: Type.Boolean({
    description: "Whether source.key.form shows a form for it. False: an operator writes it.",
  }),
  on: Type.Boolean({ description: "Whether client.yaml turns on something that reads it." }),
  pipe: Type.Boolean({ description: "Whether it is the client's own pipe's." }),
  connector: Type.Optional(
    Type.String({ description: "The tool it signs in to, as Dipper Connectors names it." }),
  ),
  key: KeyStatus,
});

/** What source.key.list returns: never a key. */
export const SourceKeyList = Type.Object({
  set_up: Type.Boolean({ description: "Whether sources are set up in this workspace." }),
  connections: Type.Array(SourceKey, {
    description: "One for each settings file that something in client.yaml reads or that is set.",
  }),
  others: Type.Array(
    Type.Object({
      source: Type.String({ description: "The source's name, which source.key.form takes." }),
      label: Type.String({ description: "What people call it." }),
      connections: Type.Boolean({
        description: "Whether its key is entered for a named connection.",
      }),
      guided: Type.Optional(
        Type.Literal(true, { description: "Whether its form has the steps to get its key." }),
      ),
    }),
    { description: "Library sources whose key has a form and isn't among connections." },
  ),
});

export const KeyForm = Type.Object({
  source: Type.String(),
  connection: Type.Optional(Connection),
  file: Type.String({ description: "The settings file the key is written to." }),
  sources: Type.Array(Type.String(), { description: "Every source that reads the file." }),
  hosts: Type.Array(Type.String(), { description: "Where the loader sends the key." }),
  fields: Type.Array(KeyField),
  setup: Type.Optional(SetupGuide),
  key: KeyStatus,
});

/** What the test of a key found. */
export const KeyChecks = Type.Array(
  Type.Object({
    label: Type.String({ description: "What was checked, as it turned out." }),
    state: Type.Enum(["passed", "failed"]),
    fix: Type.String({ description: "What to do about a failure. Empty when it passed." }),
    step: Type.String({ description: "The setup step that fixes it. Empty: the key itself." }),
  }),
  { minItems: 1 },
);

/** What source.key.check returns. */
export const KeyChecked = Type.Object({
  source: Type.String(),
  run: LoadRun,
  checks: Type.Optional(KeyChecks),
});
export type KeyChecked = Static<typeof KeyChecked>;

export const AddedSource = Type.Object({
  source: Type.String(),
  connection: Type.Optional(Type.String()),
  wrote: Type.String({ description: "The block added to client.yaml, as YAML." }),
  key: KeyStatus,
  load: Type.Optional(Load),
  next: Type.String({ description: "What is left to do, in words." }),
});

/** What source.remove returns. */
export const RemovedSource = Type.Object({
  source: Type.String(),
  connection: Type.Optional(Type.String()),
  removed: Type.String({ description: "The block taken out of client.yaml, as YAML." }),
  deleted: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "The dbt source files for its raw tables deleted in the same commit, in the client repo.",
    }),
  ),
  load: Type.Optional(Load),
  next: Type.String({ description: "What stays and what is left to do, in words." }),
});

/** What source.set and source.table.set return, besides the place they changed. */
export const SettingsChanged = Type.Object({
  changed: Type.Array(
    Type.Object({
      key: Type.String(),
      before: Type.Optional(Type.Unknown({ description: "Left out where it wasn't set." })),
      after: Type.Optional(Type.Unknown({ description: "Left out where it was taken out." })),
    }),
    { description: "The settings that changed. Empty when each had its value already." },
  ),
  load: Type.Optional(Load),
  next: Type.String({ description: "What the change does to the next load, in words." }),
});

/** What source.key.set returns: never the key. */
export const KeySet = Type.Object({
  source: Type.String(),
  connection: Type.Optional(Type.String()),
  key: KeyStatus,
  reloaded: Type.Boolean({ description: "Whether Dagster loaded the sources that read it." }),
});

export type KeyStatus = Static<typeof KeyStatus>;
export type SourceKey = Static<typeof SourceKey>;
export type SourceKeyList = Static<typeof SourceKeyList>;
export type KeyForm = Static<typeof KeyForm>;
export type AddedSource = Static<typeof AddedSource>;
export type SourceList = Static<typeof SourceList>;
export type RemovedSource = Static<typeof RemovedSource>;
export type SettingsChanged = Static<typeof SettingsChanged>;
export type KeySet = Static<typeof KeySet>;

/** Only a single, explicitly public text field can be shown and saved as part of a host. */
export function publicHostField(
  fields: readonly KeyField[],
  name: string | undefined,
): KeyField | undefined {
  const matches = fields.filter((field) => field.name === name);
  const [field] = matches;
  return matches.length === 1 && field?.kind === "text" && !field.secret ? field : undefined;
}

/**
 * The hosts a key goes to, as the person sees and confirms them: each public value they entered in
 * its place. A form an old chat card kept may name unsafe fields, which stay as they were.
 */
export function displayedHosts(
  form: Pick<KeyForm, "hosts" | "fields" | "setup">,
  values: Readonly<Record<string, string>>,
): string[] {
  return form.hosts.map((host) => {
    const match = /^the (\w[\w ]*) you enter((?:\.[a-zA-Z0-9-]+)*)$/u.exec(host);
    const name = match?.[1]?.replaceAll(" ", "_");
    const field = publicHostField(form.fields, name);
    if (field === undefined) {
      return host;
    }
    const typed = readField(form.setup, field.name, values[field.name] ?? "");
    return typed === "" ? host : typed + (match?.[2] ?? "");
  });
}
