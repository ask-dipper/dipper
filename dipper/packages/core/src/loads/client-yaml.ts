// client.yaml in the client repo, where Dipper Connectors reads how often each source's load runs
// (concept/data-stack.md#changing-how-often-a-load-runs). Dipper changes one value and leaves
// every other character, comments included, as it was.
import { type Document, isMap, isNode, isScalar, type Pair, Scalar, type YAMLMap } from "yaml";
import { canonical } from "../json.ts";
import { CommandError } from "../errors.ts";
import { clientBlocks, parseClientYaml, type ClientBlocks } from "../toolkit/client-yaml.ts";

/** The file's path in the client repo. */
export const CLIENT_YAML = "client.yaml";

/** A per-tab schedule setting that inherits from its connection's schedule when unset. */
const TAB_SCHEDULE = /^(sources\.[^.]+\.[^.]+)\.tables\.([^.]+)\.(schedule\.(?:refresh|at))$/u;

/** The connection-level setting a per-tab schedule setting falls back to, if any. */
function fallbackSetting(setting: string): string | undefined {
  const match = TAB_SCHEDULE.exec(setting);
  const conn = match?.[1];
  const field = match?.[3];
  return conn !== undefined && field !== undefined ? `${conn}.${field}` : undefined;
}

/** The YAML ranges belong to this exact text. A splice makes a new file, parsed only if read. */
export interface ScheduleFile {
  readonly text: string;
  readonly doc: Document;
  readonly settings: ScheduleSettings;
}

export function scheduleFile(text: string): ScheduleFile {
  let doc: Document | undefined;
  let settings: ScheduleSettings | undefined;
  return {
    text,
    get doc() {
      return (doc ??= parseClientYaml(text));
    },
    get settings() {
      return (settings ??= scheduleSettings(this.doc));
    },
  };
}

export interface ScheduleSettings {
  readonly blocks: ClientBlocks;
  readonly writable: (job: string, setting: string) => string;
  readonly cadence: (setting: string) => string | undefined;
  readonly time: (setting: string | undefined) => string | undefined;
}

/** Each lookup, including per-tab fallbacks, reads the same copy of client.yaml. */
export function scheduleSettings(yaml: string | Document | undefined): ScheduleSettings {
  const doc = typeof yaml === "string" ? parseClientYaml(yaml) : yaml;
  const blocks = clientBlocks(doc);
  const tablesByJob = new Map<string, Map<string, string>>();

  // Inherited tags name the connection. Match the whole configured job,
  // since an underscore can be part of either the connection or table name.
  function writable(job: string, setting: string): string {
    const match = /^sources\.([a-z0-9_]+)\.([a-z0-9_]+)\.schedule\./u.exec(setting);
    if (!match) {
      return setting;
    }
    const [, source = "", connection = ""] = match;
    let jobs = tablesByJob.get(match[0]);
    if (jobs === undefined) {
      const names = blocks.namesUnder(["sources", source, connection, "tables"]);
      jobs = new Map(names.map((name) => [`${source}_${connection}_${name}_load`, name]));
      tablesByJob.set(match[0], jobs);
    }
    const table = jobs.get(job);
    return table === undefined
      ? setting
      : setting.replace(".schedule.", `.tables.${table}.schedule.`);
  }

  function scalar(setting: string) {
    const node: unknown = doc?.getIn(setting.split("."), true);
    return isScalar(node) ? node : undefined;
  }

  function stringAt(setting: string | undefined) {
    const value = setting === undefined ? undefined : scalar(setting)?.value;
    return typeof value === "string" ? value : undefined;
  }

  function cadence(setting: string) {
    return stringAt(setting) ?? stringAt(fallbackSetting(setting));
  }

  function timeAt(setting: string | undefined) {
    const at = stringAt(setting);
    return at !== undefined && /^\d{2}:\d{2}$/u.test(at) ? at : undefined;
  }

  function time(setting: string | undefined) {
    const own = timeAt(setting);
    if (setting === undefined || own !== undefined) {
      return own;
    }
    // A tab with its own cadence never inherits the connection's time of day.
    const fallback = fallbackSetting(setting);
    return fallback === undefined || scalar(setting.replace(/\.at$/u, ".refresh")) !== undefined
      ? undefined
      : timeAt(fallback);
  }

  return { blocks, cadence, time, writable };
}

/** The value as JSON, which YAML reads the same, but a cadence keeps the quotes the old one had. */
function written(node: unknown, value: unknown): string {
  if (typeof value !== "string" || !/^[a-z]\w+$/u.test(value) || !isScalar(node)) {
    return canonical(value);
  }
  if (node.type === Scalar.QUOTE_DOUBLE) {
    return `"${value}"`;
  }
  return node.type === Scalar.QUOTE_SINGLE ? `'${value}'` : value;
}

/** The pair at a dotted setting, with the mapping that holds it. */
function pairAt(
  { doc }: ScheduleFile,
  setting: string,
): { readonly key: string; readonly map: YAMLMap; readonly pair: Pair | undefined } | undefined {
  const path = setting.split(".");
  const key = path.pop();
  const map: unknown = doc.getIn(path, true);
  if (!isMap(map) || key === undefined) {
    return undefined;
  }
  const pair = map.items.find((each) => isScalar(each.key) && each.key.value === key);
  return { key, map, pair };
}

/** Where a node's text begins and ends, when the parser kept it. */
function spanOf(node: unknown): readonly [number, number] | undefined {
  if (!isNode(node) || node.range === undefined || node.range === null) {
    return undefined;
  }
  return [node.range[0], node.range[1]];
}

/** The line that holds an offset: where it starts, and where it ends, before its newline. */
function lineAround(text: string, at: number): { readonly start: number; readonly end: number } {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const newline = text.indexOf("\n", at);
  return { start, end: newline === -1 ? text.length : newline };
}

const AUDIT_FIELD = /^(.+\.schedule)\.audits\.(daily|weekly)\.(?:at|calendar)$/u;

/** Whether client.yaml holds an empty mapping or null value at a dotted path. */
function isEmptyContainer({ doc }: ScheduleFile, path: string): boolean {
  const node: unknown = doc.getIn(path.split("."), true);
  return (
    node === null ||
    (isScalar(node) && node.value === null) ||
    (isMap(node) && node.items.length === 0)
  );
}

function trimNewlineEnd(text: string, minOffset: number, endOffset: number): number {
  let out = endOffset;
  while (out > minOffset && (text[out - 1] === "\n" || text[out - 1] === "\r")) {
    out--;
  }
  return out;
}

/** Put a new key after the last pair, preserving the enclosing map's style and indent. */
function inserted(text: string, map: YAMLMap, entry: string): string | undefined {
  const last = map.items.at(-1);
  if (last === undefined) {
    // An empty mapping is written as {}. A bare key would be a null scalar.
    const span = spanOf(map);
    if (span === undefined) {
      return undefined;
    }
    const [start, end] = span;
    // Keep comments inside the braces. For a plain {}, undo must replay the old spelling.
    return /^\{\s*\}$/u.test(text.slice(start, end))
      ? `${text.slice(0, start)}{${entry}}${text.slice(end)}`
      : text.slice(0, start + 1) + entry + text.slice(start + 1);
  }
  const key = spanOf(last.key);
  if (key === undefined) {
    return undefined;
  }
  const end = spanOf(last.value)?.[1] ?? key[1];
  if (map.flow === true) {
    return `${text.slice(0, end)}, ${entry}${text.slice(end)}`;
  }
  const indent = text.slice(lineAround(text, key[0]).start, key[0]);
  const at = lineAround(text, trimNewlineEnd(text, key[0], end)).end;
  return `${text.slice(0, at)}\n${indent}${entry}${text.slice(at)}`;
}

/** Write just one value, leaving surrounding comments, quoting and map styles alone.
 * A JSON value is also a YAML flow value, with clock times and dates safely quoted. */
export function withScheduleValue(
  file: ScheduleFile,
  setting: string,
  value: unknown,
): ScheduleFile {
  if (value === undefined) {
    return withoutField(file, setting);
  }
  const { text } = file;
  const found = pairAt(file, setting);
  const span = spanOf(found?.pair?.value);
  if (found?.pair !== undefined && span !== undefined) {
    const [start, end] = span;
    return scheduleFile(
      text.slice(0, start) +
        written(found.pair.value, value) +
        text.slice(trimNewlineEnd(text, start, end)),
    );
  }
  const next =
    found === undefined
      ? undefined
      : inserted(text, found.map, `${found.key}: ${canonical(value)}`);
  if (next === undefined) {
    throw new CommandError("not_found", `No mapping for ${setting} in client.yaml.`);
  }
  return scheduleFile(next);
}

/** In a flow map, take the preceding comma if there is one, otherwise the following comma. */
function withoutInline(text: string, map: YAMLMap, pair: Pair, start: number, end: number): string {
  const index = map.items.indexOf(pair);
  const before = spanOf(map.items[index - 1]?.value);
  if (before !== undefined) {
    return text.slice(0, before[1]) + text.slice(end);
  }
  const after = spanOf(map.items[index + 1]?.key);
  return text.slice(0, start) + text.slice(after?.[0] ?? end);
}

/** Take the adjacent comma in a flow map, or the whole lines in a block map. */
function stripPair(file: ScheduleFile, setting: string): ScheduleFile {
  const found = pairAt(file, setting);
  const key = spanOf(found?.pair?.key);
  if (found?.pair === undefined || key === undefined) {
    return file;
  }
  const { map, pair } = found;
  const { text } = file;
  const end = spanOf(pair.value)?.[1] ?? key[1];
  if (map.flow === true) {
    return scheduleFile(withoutInline(text, map, pair, key[0], end));
  }
  const { start } = lineAround(text, key[0]);
  const line = lineAround(text, trimNewlineEnd(text, key[0], end));
  return scheduleFile(text.slice(0, start) + text.slice(line.end + 1));
}

/** Removes an audit slot mapping (such as daily under schedule.audits) and prunes empty audits. */
export function withoutAuditSlot(
  file: ScheduleFile,
  schedulePath: string,
  slot: string,
): ScheduleFile {
  const auditsPath = `${schedulePath}.audits`;
  const updated = stripPair(file, `${auditsPath}.${slot}`);
  if (updated === file) {
    return file;
  }
  return isEmptyContainer(updated, auditsPath) ? stripPair(updated, auditsPath) : updated;
}

function withoutField(file: ScheduleFile, setting: string): ScheduleFile {
  const updated = stripPair(file, setting);
  if (updated === file) {
    return file;
  }
  const match = AUDIT_FIELD.exec(setting);
  if (match?.[1] === undefined || match[2] === undefined) {
    return updated;
  }
  const [, schedulePath, slot] = match;
  const slotPath = `${schedulePath}.audits.${slot}`;
  return isEmptyContainer(updated, slotPath)
    ? withoutAuditSlot(updated, schedulePath, slot)
    : updated;
}
