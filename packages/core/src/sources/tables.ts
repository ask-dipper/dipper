// The tables one source, or one of its connections, lists in client.yaml
// (concept/connectors.md#the-tables-of-a-connection). Pipelines publishes a block with a `tables`
// map for each source that lets a client choose what it loads: a BigQuery or Snowflake
// connection's tables, a Google Sheets connection's tabs. Each key is the raw table's name and
// each value is that table's own settings. Dipper adds or takes out one entry and leaves the rest
// of the file, comments included, as it was.
import Type from "typebox";
import { Value } from "typebox/value";
import { Document, isMap, isNode, isScalar, parseDocument } from "yaml";
import { CommandError } from "../errors.ts";
import { quoted } from "./client-yaml.ts";
import type { Placement } from "./placement.ts";

/** The setting that holds a block's tables. */
const TABLES = "tables";

/** A block whose tables are a map by table name, as Pipelines publishes it. */
const Listing = Type.Object({
  properties: Type.Object({
    [TABLES]: Type.Object({ additionalProperties: Type.Record(Type.String(), Type.Unknown()) }),
  }),
});

/**
 * Pipelines also writes <table>_keys beside a windowed table: every key the source has now, which
 * prunes rows deleted there. It comes and goes with its table.
 */
const KEYS_SUFFIX = "_keys";

/** Refuses a source whose block lists no tables in the Pipelines version the client pins. */
export function mustListTables({ preset, label }: Placement): void {
  if (!Value.Check(Listing, preset.block)) {
    throw new CommandError(
      "not_set_up",
      `${label} lists no tables in client.yaml in this client's Pipelines version, so there is none to add or take out. source.list says what each source takes. Where it should list them, upgrade Pipelines first.`,
    );
  }
}

/** Where the block's tables are in client.yaml. */
const listOf = ({ path }: Placement): string[] => [...path, TABLES];

function parsed(text: string | undefined): Document.Parsed {
  if (text === undefined) {
    throw new CommandError("not_found", "The client repo has no client.yaml.");
  }
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new CommandError("invalid_input", "client.yaml in the client repo doesn't parse.");
  }
  return doc;
}

/** The tables the block lists, by name, or undefined where it lists none. */
export function listedTables(text: string | undefined, placement: Placement): string[] | undefined {
  const map: unknown =
    text === undefined ? undefined : parseDocument(text).getIn(listOf(placement), true);
  return isMap(map)
    ? map.items.map(({ key }) => String(isScalar(key) ? key.value : key))
    : undefined;
}

/** Whether a load of the block still writes the raw table: a listed table, or one's keys. */
export function listingOf(listed: readonly string[], raw: string): string | undefined {
  const name = raw.toLowerCase();
  const direct = listed.find((each) => each.toLowerCase() === name);
  return (
    direct ??
    (name.endsWith(KEYS_SUFFIX)
      ? listed.find((each) => each.toLowerCase() === name.slice(0, -KEYS_SUFFIX.length))
      : undefined)
  );
}

/**
 * The raw tables a table leaves in its dataset: itself, and its keys, unless the block lists
 * another table by that name, which is that table's own.
 */
export function rawTablesOf(table: string, listed: readonly string[]): string[] {
  const keys = `${table}${KEYS_SUFFIX}`;
  return listed.includes(keys) ? [table] : [table, keys];
}

/** A table's settings as client.yaml holds them, or undefined when the block doesn't list it. */
export function tableSettings(
  text: string | undefined,
  placement: Placement,
  table: string,
): { settings: unknown } | undefined {
  const doc = parseDocument(text ?? "");
  const path = [...listOf(placement), table];
  if (!doc.hasIn(path)) {
    return undefined;
  }
  const node: unknown = doc.getIn(path, true);
  return { settings: isNode(node) ? node.toJSON() : (node ?? null) };
}

/** client.yaml with the table added after the ones the block lists. */
export function withTable(
  text: string | undefined,
  placement: Placement,
  { table, settings }: { table: string; settings: unknown },
): string {
  const doc = parsed(text);
  const path = listOf(placement);
  if (!isMap(doc.getIn(path, true))) {
    throw new CommandError("not_found", `client.yaml has no ${path.join(".")}.`);
  }
  doc.setIn([...path, table], quoted(doc, settings));
  return doc.toString();
}

/** client.yaml without the block's table. */
export function withoutTable(
  text: string | undefined,
  placement: Placement,
  table: string,
): string {
  const doc = parsed(text);
  doc.deleteIn([...listOf(placement), table]);
  return doc.toString();
}

/** The table as client.yaml writes it. */
export function tableText(table: string, settings: unknown): string {
  return new Document({ [table]: settings }).toString().trimEnd();
}
