// Turning a preset on in client.yaml (concept/connectors.md#the-standard-library): Dipper adds the
// source's block under sources, with only the settings the preset offers, checked against the shape
// Dipper Connectors publishes for it, and leaves the rest of the file, comments included, as it was.
import Type from "typebox";
import { Value } from "typebox/value";
import { Document, isMap, isNode, isScalar, parseDocument, Scalar, visit, type Node } from "yaml";
import { CommandError } from "../errors.ts";
import type { Preset } from "./library.ts";
import type { Placement } from "./placement.ts";

/** Settings Dipper fills in itself, from source.add's own inputs. */
const OWN = new Set(["schedule", "history_start", "retain_from"]);

/** Other configuration a Developer can provide when turning the source on. */
export function settingsForSourceAdd(preset: Preset): readonly string[] {
  return preset.settings.filter((name) => !OWN.has(name));
}

/** What the person chose for the new source. */
export interface Turning {
  /** How often its schedule runs, for a preset with one. */
  readonly cadence?: string | undefined;
  /** Where its schedule's runs start, for a preset whose schedule takes a start. */
  readonly start?: string | undefined;
  /** Where its history starts, for a preset that takes one. */
  readonly historyStart?: string | undefined;
  /** Its other settings, such as Loop Returns' shop_id or a BigQuery connection's tables. */
  readonly settings?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * The settings client.yaml must give the preset, besides its schedule: history_start, which
 * source.add takes as historyStart, and the rest, which it takes in settings.
 */
export function neededSettings(preset: Preset): string[] {
  const required: unknown = preset.block?.["required"];
  if (!Value.Check(Type.Array(Type.String()), required)) {
    return [];
  }
  return required.filter((setting) => setting !== "schedule");
}

/** The settings beyond schedule and history start, each one the preset takes. */
function otherSettings(preset: Preset, settings: Readonly<Record<string, unknown>> = {}) {
  for (const name of Object.keys(settings)) {
    if (name === "retain_from") {
      throw new CommandError("invalid_input", "Use a confirmed history trim to set this cutoff.");
    }
    if (OWN.has(name)) {
      throw new CommandError(
        "invalid_input",
        `Give ${name === "schedule" ? "the schedule as cadence and start" : "history_start as historyStart"}, not in settings.`,
      );
    }
    if (!preset.settings.includes(name)) {
      const takes = settingsForSourceAdd(preset);
      throw new CommandError(
        "invalid_input",
        `${preset.source} takes no setting named ${name}.${takes.length > 0 ? ` It takes ${takes.join(", ")}.` : ""}`,
      );
    }
  }
  return settings;
}

/** The cadence to write: the one asked for if the preset allows it, daily or its slowest if not. */
function cadenceFor(preset: Preset, asked: string | undefined): string | undefined {
  const { cadences } = preset;
  if (cadences.length === 0) {
    if (asked !== undefined) {
      throw new CommandError("invalid_input", `${preset.source} runs by hand, with no schedule.`);
    }
    return undefined;
  }
  const chosen = asked ?? (cadences.includes("daily") ? "daily" : cadences.at(-1));
  if (chosen === undefined || !cadences.includes(chosen)) {
    throw new CommandError(
      "invalid_input",
      `${preset.source}'s schedule takes ${cadences.join(", ")}.`,
    );
  }
  return chosen;
}

export interface ScheduleBlock {
  readonly start?: string;
  readonly refresh: string;
}

/** The first schedule follows the preset's shape. Default the start to the current whole second. */
export function scheduleBlock(
  preset: Preset,
  cadence: string,
  start: string | undefined,
  now: () => Date,
): ScheduleBlock {
  const first =
    start ??
    now()
      .toISOString()
      .replace(/\.\d{3}Z$/u, "Z");
  return {
    ...(preset.schedule.includes("start") ? { start: first } : {}),
    refresh: cadence,
  };
}

/** The source's block in client.yaml: its settings, schedule, and history start, or null for none. */
export function blockOf(
  preset: Preset,
  turning: Turning,
  now: () => Date,
): Record<string, unknown> | null {
  const cadence = cadenceFor(preset, turning.cadence);
  const block: Record<string, unknown> = { ...otherSettings(preset, turning.settings) };
  if (preset.settings.includes("schedule") && cadence !== undefined) {
    block["schedule"] = scheduleBlock(preset, cadence, turning.start, now);
  }
  if (turning.historyStart !== undefined) {
    if (!preset.settings.includes("history_start")) {
      throw new CommandError("invalid_input", `${preset.source} takes no history start.`);
    }
    block["history_start"] = turning.historyStart;
  }
  return Object.keys(block).length === 0 ? null : block;
}

/**
 * Checks the block against the shape Dipper Connectors publishes for it, so a wrong value is refused with
 * its setting's path rather than stopping every load once Dagster reads client.yaml.
 */
export function checkBlock(placement: Placement, block: unknown): void {
  const schema = placement.preset.block;
  if (schema === undefined) {
    return;
  }
  const [first] = Value.Errors(schema, block);
  if (first === undefined) {
    return;
  }
  const where = [...placement.path, ...first.instancePath.split("/").filter(Boolean)].join(".");
  // JSON Schema says "schema is false" of a setting the block doesn't allow.
  const said = first.message === "schema is false" ? "is not a setting it takes" : first.message;
  const needs = neededSettings(placement.preset).join(", ");
  throw new CommandError(
    "invalid_input",
    `client.yaml's ${where} ${said}.${needs === "" ? "" : ` ${placement.preset.source} needs ${needs}.`}`,
  );
}

/** A key with no settings still turns a source on. */
function hasBlock(doc: Document | undefined, path: readonly string[]): boolean {
  const parent: unknown = doc?.getIn(path.slice(0, -1), true);
  return isMap(parent) && parent.has(path.at(-1));
}

/** Read-only lookups for the sources, connections, tables and pipes in one client.yaml. */
export interface ClientBlocks {
  readonly has: (path: readonly string[]) => boolean;
  /** Keep the original value for validation or rollback, including an explicit null. */
  readonly value: (path: readonly string[]) => unknown;
  /** Absence differs from an empty map when deciding which raw tables to declare. */
  readonly namesIfMap: (path: readonly string[]) => string[] | undefined;
  readonly namesUnder: (path: readonly string[]) => string[];
}

function mapNames(node: unknown): string[] | undefined {
  return isMap(node)
    ? node.items.map(({ key }) => String(isScalar(key) ? key.value : key))
    : undefined;
}

/**
 * Read an already checked document, or parse the text on first use. A load named directly by
 * the contract may need no lookups at all.
 */
export function clientBlocks(source: string | Document | undefined): ClientBlocks {
  let parsed: Document | undefined;
  const document = () => (typeof source === "string" ? (parsed ??= parseDocument(source)) : source);
  const namesIfMap = (path: readonly string[]) => mapNames(document()?.getIn(path, true));
  return {
    has: (path) => hasBlock(document(), path),
    value: (path): unknown => {
      const node: unknown = document()?.getIn(path, true);
      return isNode(node) ? node.toJSON() : node;
    },
    namesIfMap,
    namesUnder: (path) => namesIfMap(path) ?? [],
  };
}

/** client.yaml with the source's block added at its path. */
export function withSource(
  text: string | undefined,
  path: readonly string[],
  block: unknown,
): string {
  const doc = parseClientYaml(text);
  if (hasBlock(doc, path)) {
    throw new CommandError("conflict", `client.yaml turns ${path.slice(1).join(".")} on already.`);
  }
  doc.setIn(path, quoted(doc, block));
  return doc.toString();
}

/**
 * The block as a YAML node, its dates and times in double quotes, as client.yaml writes them, so
 * YAML readers take them as text rather than as timestamps of their own.
 */
export function quoted(doc: Document, block: unknown): Node {
  const node = doc.createNode(block);
  visit(node, {
    Scalar(_key, scalar) {
      if (typeof scalar.value === "string" && /^\d{4}-\d{2}-\d{2}/u.test(scalar.value)) {
        scalar.type = Scalar.QUOTE_DOUBLE;
      }
    },
  });
  return node;
}

/** The block as client.yaml holds it, under its path below sources. */
export function blockText(path: readonly string[], block: unknown): string {
  const doc = new Document({});
  doc.setIn(path.slice(1), quoted(doc, block));
  return doc.toString().trimEnd();
}

/** client.yaml without the source's block, to put back an add Dagster couldn't load. */
export function withoutSource(
  text: string | undefined,
  path: readonly string[],
): string | undefined {
  if (text === undefined) {
    return text;
  }
  const doc = parseDocument(text);
  doc.deleteIn(path);
  const parent: unknown = doc.getIn(path.slice(0, -1), true);
  if (path.length > 2 && isMap(parent) && parent.items.length === 0) {
    // The last connection taken out leaves no empty sources.bigquery behind.
    doc.deleteIn(path.slice(0, -1));
  }
  return doc.toString();
}

export function parseClientYaml(text: string | undefined): ReturnType<typeof parseDocument> {
  if (text === undefined) {
    throw new CommandError("not_found", "The client repo has no client.yaml.");
  }
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new CommandError("invalid_input", "client.yaml in the client repo doesn't parse.");
  }
  return doc;
}

/** The source's block as plain data: undefined when it is off, null when it is on with no settings. */
export function sourceBlock(doc: Document, path: readonly string[]): unknown {
  if (!hasBlock(doc, path)) {
    return undefined;
  }
  const node: unknown = doc.getIn(path, true);
  return isMap(node) ? node.toJSON() : null;
}
