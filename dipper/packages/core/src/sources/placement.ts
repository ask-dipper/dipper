// Where one source lives: its settings file, its block in client.yaml, and its loads. Most sources
// have one of each. A source with named connections, such as BigQuery, has one per connection,
// named in its file (bigquery_<name>.json), its block (sources.bigquery.<name>), and its load.
import { CommandError } from "../errors.ts";
import { CONNECTION, TABLE, type Preset } from "./library.ts";

/** A connection's name: what client.yaml takes as its key, and Dipper Connectors as its dataset name. */
const NAME = /^[a-z][a-z0-9_]*$/u;

export interface Placement {
  readonly preset: Preset;
  /** The connection's name, for a source with named connections. */
  readonly connection?: string;
  /** Its settings file, such as klaviyo.json or bigquery_vendor.json. */
  readonly file: string;
  /** Its block's path in client.yaml. */
  readonly path: readonly string[];
  /** The loads Dagster lists once it is on, by job name. */
  readonly loads: readonly string[];
  /** How Dipper names it to the person: klaviyo, or bigquery.vendor. */
  readonly label: string;
}

/** Whether client.yaml takes the text as a connection's name. */
export const isConnectionName = (text: string): boolean => NAME.test(text);

/** The connection whose key the file holds, such as vendor for bigquery_vendor.json. */
export function connectionOfFile({ file: template }: Preset, file: string): string | undefined {
  const [before, after] = template.split(CONNECTION);
  if (before === undefined || after === undefined) {
    return undefined;
  }
  const name = file.slice(before.length, -after.length);
  return `${before}${name}${after}` === file && isConnectionName(name) ? name : undefined;
}

/** The source, or one of its connections, with the connection's name filled in everywhere. */
export function placementOf(preset: Preset, connection: string | undefined): Placement {
  const { source } = preset;
  if (!preset.connections) {
    if (connection !== undefined) {
      throw new CommandError("invalid_input", `${source} has no named connections.`);
    }
    const path = ["sources", source];
    return { preset, file: preset.file, path, loads: preset.loads, label: source };
  }
  if (connection === undefined) {
    throw new CommandError(
      "invalid_input",
      `${source} is set up one connection at a time: name the connection, such as vendor.`,
    );
  }
  if (!NAME.test(connection)) {
    throw new CommandError(
      "invalid_input",
      `A connection's name is lowercase letters, digits, and underscores, starting with a letter.`,
    );
  }
  const named = (text: string) => text.replaceAll(CONNECTION, connection);
  return {
    preset,
    connection,
    file: named(preset.file),
    path: ["sources", source, connection],
    loads: preset.loads.map(named),
    label: `${source}.${connection}`,
  };
}

/** The specific Dagster load name for a table of this placement, filling in <table> if present. */
export function loadNameForTable(placement: Placement, table: string): string | undefined {
  const [template] = placement.loads;
  return template?.replaceAll(TABLE, table);
}

/** Whether a preset or its placement registers one Dagster load per listed table. */
export const hasPerTableLoads = ({ loads }: Pick<Placement, "loads">): boolean =>
  loads.some((template) => template.includes(TABLE));
