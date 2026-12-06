// client.yaml in the client repo, where Pipelines reads how often each source's load runs
// (concept/data-stack.md#changing-how-often-a-load-runs). Dipper changes one value and leaves
// every other character, comments included, as it was.
import Type from "typebox";
import { Value } from "typebox/value";
import { isMap, isNode, isScalar, type Pair, parseDocument, Scalar, type YAMLMap } from "yaml";
import { CommandError } from "../errors.ts";
import { checkBlock, sourceBlock } from "../sources/client-yaml.ts";
import type { Placement } from "../sources/placement.ts";
import { Day } from "./history.ts";

/** The file's path in the client repo. */
export const CLIENT_YAML = "client.yaml";

/** The scalar at a dotted setting, such as sources.shopify_orders.schedule.refresh. */
function scalarAt(text: string | undefined, setting: string): Scalar | undefined {
  if (text === undefined) {
    return undefined;
  }
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new CommandError("invalid_input", "client.yaml in the client repo doesn't parse.");
  }
  const node: unknown = doc.getIn(setting.split("."), true);
  return isScalar(node) ? node : undefined;
}

/** A per-tab schedule setting that inherits from its connection's schedule when unset. */
const TAB_SCHEDULE = /^(sources\.[^.]+\.[^.]+)\.tables\.([^.]+)\.(schedule\.(?:refresh|at))$/u;

/** The connection-level setting a per-tab schedule setting falls back to, if any. */
function fallbackSetting(setting: string): string | undefined {
  const match = TAB_SCHEDULE.exec(setting);
  const conn = match?.[1];
  const field = match?.[3];
  return conn !== undefined && field !== undefined ? `${conn}.${field}` : undefined;
}

/** Whether client.yaml sets the exact scalar at setting (without falling back). */
export const hasSetting = (text: string | undefined, setting: string): boolean =>
  scalarAt(text, setting) !== undefined;

/** The cadence the setting gives now, or undefined when client.yaml doesn't set it. */
export function cadenceIn(text: string | undefined, setting: string): string | undefined {
  const own = scalarAt(text, setting)?.value;
  if (typeof own === "string") {
    return own;
  }
  const fallback = fallbackSetting(setting);
  const inherited = fallback === undefined ? undefined : scalarAt(text, fallback)?.value;
  return typeof inherited === "string" ? inherited : undefined;
}

/** The time of day the setting gives now, such as 00:00, or undefined when the file gives none. */
export function timeIn(text: string | undefined, setting: string): string | undefined {
  const own = scalarAt(text, setting)?.value;
  if (typeof own === "string" && /^\d{2}:\d{2}$/u.test(own)) {
    return own;
  }
  const fallback = fallbackSetting(setting);
  if (fallback === undefined) {
    return undefined;
  }
  // Only inherit the connection's time of day when the tab has no schedule block of its own.
  const ownRefresh = setting.replace(/\.at$/u, ".refresh");
  if (scalarAt(text, ownRefresh) !== undefined) {
    return undefined;
  }
  const inherited = scalarAt(text, fallback)?.value;
  return typeof inherited === "string" && /^\d{2}:\d{2}$/u.test(inherited) ? inherited : undefined;
}

/** The value as written in the file, in the quotes the old one had. */
function written(node: Scalar, cadence: string): string {
  if (node.type === Scalar.QUOTE_DOUBLE) {
    return `"${cadence}"`;
  }
  return node.type === Scalar.QUOTE_SINGLE ? `'${cadence}'` : cadence;
}

/** Adds a per-tab schedule block in client.yaml when the tab inherits its connection's schedule. */
function withTabSchedule(
  text: string,
  setting: string,
  block: Readonly<Record<string, string>>,
): string | undefined {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new CommandError("invalid_input", "client.yaml in the client repo doesn't parse.");
  }
  const tablePath = setting.split(".").slice(0, -2);
  const tableNode: unknown = doc.getIn(tablePath, true);
  if (!isMap(tableNode)) {
    return undefined;
  }
  const scheduleNode = doc.createNode(block);
  if (isMap(scheduleNode) && "at" in block) {
    for (const pair of scheduleNode.items) {
      if (isScalar(pair.key) && pair.key.value === "at" && isScalar(pair.value)) {
        pair.value.type = Scalar.QUOTE_DOUBLE;
      }
    }
  }
  tableNode.set("schedule", scheduleNode);
  return doc.toString();
}

/** Removes a per-tab schedule block added to override its connection's schedule. */
export function withoutScheduleBlock(
  text: string | undefined,
  setting: string,
): string | undefined {
  if (text === undefined) {
    return text;
  }
  const doc = parseDocument(text);
  doc.deleteIn(setting.split(".").slice(0, -1));
  return doc.toString();
}

/**
 * The file with the setting's value replaced by the cadence, and nothing else changed. When the
 * setting is a per-tab schedule override that inherits from its connection, writes the tab's
 * schedule block. Throws not_found when client.yaml doesn't set it.
 */
export function withCadence(text: string | undefined, setting: string, cadence: string): string {
  const node = scalarAt(text, setting);
  const range = node?.range;
  if (text !== undefined && node !== undefined && range !== undefined && range !== null) {
    const [start, end] = range;
    return `${text.slice(0, start)}${written(node, cadence)}${text.slice(end)}`;
  }
  if (text !== undefined && fallbackSetting(setting) !== undefined) {
    const added = withTabSchedule(text, setting, { refresh: cadence });
    if (added !== undefined) {
      return added;
    }
  }
  throw new CommandError("not_found", `client.yaml in the client repo doesn't set ${setting}.`);
}

/** The pair at a dotted setting, with the mapping that holds it. */
function pairAt(
  text: string,
  setting: string,
): { readonly map: YAMLMap; readonly pair: Pair | undefined } | undefined {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new CommandError("invalid_input", "client.yaml in the client repo doesn't parse.");
  }
  const path = setting.split(".");
  const key = path.pop();
  const map: unknown = doc.getIn(path, true);
  if (!isMap(map) || key === undefined) {
    return undefined;
  }
  const pair = map.items.find((each) => isScalar(each.key) && each.key.value === key);
  return { map, pair };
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

/** The spans of a pair's key and value, and whether its mapping is written inline. */
interface Placed {
  readonly flow: boolean;
  readonly key: readonly [number, number];
  readonly value: readonly [number, number];
}

/** A pair where it sits, with the mapping that holds it. */
type Found = Placed & { readonly pair: Pair; readonly map: YAMLMap };

/** Where the setting's pair sits in the file, when the file has it. */
function placed(text: string, setting: string): Found | undefined {
  const found = pairAt(text, setting);
  const key = spanOf(found?.pair?.key);
  const value = spanOf(found?.pair?.value);
  if (found?.pair === undefined || key === undefined || value === undefined) {
    return undefined;
  }
  return { flow: found.map.flow === true, key, value, pair: found.pair, map: found.map };
}

/** The file with an entry added after the placed pair, in its mapping's style and indent. */
function addedAfter(text: string, after: Placed, entry: string): string {
  if (after.flow) {
    const end = after.value[1];
    return `${text.slice(0, end)}, ${entry}${text.slice(end)}`;
  }
  const line = lineAround(text, after.key[0]);
  const indent = text.slice(line.start, after.key[0]);
  const { end } = lineAround(text, after.value[1]);
  return `${text.slice(0, end)}\n${indent}${entry}${text.slice(end)}`;
}

/**
 * The file with the time of day at settings.time, such as sources.shopify_orders.schedule.at,
 * replaced where the file sets it, or added after the cadence at settings.cadence beside it,
 * quoted as Pipelines reads it. Nothing else changes. Throws not_found when the file doesn't set
 * the cadence.
 */
/** Writes a tab's schedule with its inherited cadence and a new time of day, when applicable. */
function withInheritedTime(text: string, cadenceSetting: string, time: string): string | undefined {
  const inherited =
    fallbackSetting(cadenceSetting) === undefined ? undefined : cadenceIn(text, cadenceSetting);
  return inherited === undefined
    ? undefined
    : withTabSchedule(text, cadenceSetting, { refresh: inherited, at: time });
}

/** Matches a nested audit time setting and yields its parent schedule block and slot. */
const AUDIT_TIME = /^(.+\.schedule)\.audits\.(daily|weekly)\.at$/u;

/** Whether client.yaml holds an empty mapping or null value at a dotted path. */
function isEmptyContainer(text: string, path: string): boolean {
  const doc = parseDocument(text);
  const node: unknown = doc.getIn(path.split("."), true);
  return (
    node === null ||
    (isScalar(node) && node.value === null) ||
    (isMap(node) && node.items.length === 0)
  );
}

/** Where a mapping sits in text, its style, and the offset of its last item if non-empty. */
function auditSlotOf(slot: string): "daily" | "weekly" | undefined {
  return slot === "daily" || slot === "weekly" ? slot : undefined;
}

interface MapTarget {
  readonly flow: boolean;
  readonly span: readonly [number, number];
  readonly after?: string;
}

function emptyMapInsertion(
  text: string,
  mapPath: string,
  flow: boolean,
  span: readonly [number, number],
): MapTarget | undefined {
  const parent = pairAt(text, mapPath);
  const keySpan = spanOf(parent?.pair?.key);
  if (keySpan === undefined) {
    return undefined;
  }
  return flow ? { flow: true, span } : { flow: false, span, after: indentOf(text, keySpan[0]) };
}

function nonEmptyMapInsertion(text: string, last: Pair, flow: boolean): MapTarget | undefined {
  const keySpan = spanOf(last.key);
  if (keySpan === undefined) {
    return undefined;
  }
  const valueSpan = spanOf(last.value) ?? [keySpan[1], keySpan[1]];
  if (flow) {
    return { flow: true, span: [valueSpan[1], valueSpan[1]] };
  }
  const line = lineAround(text, trimNewlineEnd(text, keySpan[0], valueSpan[1]));
  return { flow: false, span: [line.end, line.end], after: indentOf(text, keySpan[0]) };
}

function mapInsertion(text: string, mapPath: string): MapTarget | undefined {
  const doc = parseDocument(text);
  const node: unknown = doc.getIn(mapPath.split("."), true);
  const span = spanOf(node);
  if (!isMap(node) || span === undefined) {
    return undefined;
  }
  const last = node.items.at(-1);
  return last === undefined
    ? emptyMapInsertion(text, mapPath, node.flow === true, span)
    : nonEmptyMapInsertion(text, last, node.flow === true);
}

function indentOf(text: string, keyStart: number): string {
  const line = lineAround(text, keyStart);
  return text.slice(line.start, keyStart);
}

function trimNewlineEnd(text: string, minOffset: number, endOffset: number): number {
  let out = endOffset;
  while (out > minOffset && (text[out - 1] === "\n" || text[out - 1] === "\r")) {
    out--;
  }
  return out;
}

/** Inserts ``keyValue`` into an existing mapping or adds an ``audits`` mapping after ``cadence``. */
function withNestedAuditTime(
  text: string,
  cadenceSetting: string,
  timeSetting: string,
  time: string,
): string {
  const match = AUDIT_TIME.exec(timeSetting);
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new CommandError(
      "not_found",
      `client.yaml in the client repo doesn't set ${cadenceSetting}.`,
    );
  }
  const [, schedulePath, slot] = match;
  const cadence = placed(text, cadenceSetting);
  if (cadence === undefined) {
    throw new CommandError(
      "not_found",
      `client.yaml in the client repo doesn't set ${cadenceSetting}.`,
    );
  }
  const slotPath = `${schedulePath}.audits.${slot}`;
  const slotTarget = mapInsertion(text, slotPath);
  if (slotTarget !== undefined) {
    return insertInMap(text, slotTarget, `at: "${time}"`, slotPath);
  }
  const auditsPath = `${schedulePath}.audits`;
  const auditsTarget = mapInsertion(text, auditsPath);
  if (auditsTarget !== undefined) {
    const entry = auditsTarget.flow
      ? `${slot}: {at: "${time}"}`
      : `${slot}:\n${auditsTarget.after ?? ""}  at: "${time}"`;
    return insertInMap(text, auditsTarget, entry, auditsPath);
  }
  const indent = indentOf(text, cadence.key[0]);
  const entry = cadence.flow
    ? `audits: {${slot}: {at: "${time}"}}`
    : `audits:\n${indent}  ${slot}:\n${indent}    at: "${time}"`;
  return addedAfter(text, cadence, entry);
}

function insertInMap(
  text: string,
  target: {
    readonly flow: boolean;
    readonly span: readonly [number, number];
    readonly after?: string;
  },
  entry: string,
  mapPath: string,
): string {
  if (target.flow) {
    if (/^\{\s*\}$/u.test(text.slice(target.span[0], target.span[1]))) {
      return `${text.slice(0, target.span[0])}{${entry}}${text.slice(target.span[1])}`;
    }
    return `${text.slice(0, target.span[1])}, ${entry}${text.slice(target.span[1])}`;
  }
  const baseIndent = target.after ?? "";
  const isEmptyBlock = target.span[0] === target.span[1] && isEmptyContainer(text, mapPath);
  if (isEmptyBlock) {
    const keyLine = lineAround(text, placedOrKeyEnd(text, mapPath));
    return `${text.slice(0, keyLine.end)}\n${baseIndent}  ${entry}${text.slice(keyLine.end)}`;
  }
  return `${text.slice(0, target.span[1])}\n${baseIndent}${entry}${text.slice(target.span[1])}`;
}

function placedOrKeyEnd(text: string, setting: string): number {
  const found = pairAt(text, setting);
  const keySpan = spanOf(found?.pair?.key);
  return keySpan?.[1] ?? 0;
}

export function withTime(
  text: string | undefined,
  settings: { readonly cadence: string; readonly time: string },
  time: string,
): string {
  if (scalarAt(text, settings.time) !== undefined) {
    return withCadence(text, settings.time, time);
  }
  if (text !== undefined && AUDIT_TIME.test(settings.time)) {
    return withNestedAuditTime(text, settings.cadence, settings.time, time);
  }
  const cadence = text === undefined ? undefined : placed(text, settings.cadence);
  if (text !== undefined && cadence !== undefined) {
    const key = settings.time.split(".").at(-1) ?? "at";
    return addedAfter(text, cadence, `${key}: "${time}"`);
  }
  const inherited =
    text === undefined ? undefined : withInheritedTime(text, settings.cadence, time);
  if (inherited !== undefined) {
    return inherited;
  }
  throw new CommandError(
    "not_found",
    `client.yaml in the client repo doesn't set ${settings.cadence}.`,
  );
}

/** The file without an inline mapping's pair, and the comma beside it. */
function flowRemoved(text: string, gone: Found): string {
  const { map } = gone;
  const index = map.items.indexOf(gone.pair);
  const before = spanOf(map.items[index - 1]?.value);
  if (before !== undefined) {
    return `${text.slice(0, before[1])}${text.slice(gone.value[1])}`;
  }
  const after = spanOf(map.items[index + 1]?.key);
  return `${text.slice(0, gone.key[0])}${text.slice(after?.[0] ?? gone.value[1])}`;
}

function stripPair(text: string, setting: string): string {
  const found = pairAt(text, setting);
  const key = spanOf(found?.pair?.key);
  if (found?.pair === undefined || key === undefined) {
    return text;
  }
  const fallbackValue: readonly [number, number] = [key[1], key[1]];
  const value = spanOf(found.pair.value) ?? fallbackValue;
  const gone: Found = {
    flow: found.map.flow === true,
    key,
    value,
    pair: found.pair,
    map: found.map,
  };
  if (gone.flow) {
    return flowRemoved(text, gone);
  }
  const endOffset = trimNewlineEnd(text, gone.key[0], gone.value[1]);
  const { start } = lineAround(text, gone.key[0]);
  const { end } = lineAround(text, endOffset);
  return `${text.slice(0, start)}${text.slice(Math.min(end + 1, text.length))}`;
}

/** Removes an audit slot mapping (such as daily under schedule.audits) and prunes empty audits. */
export function withoutAuditSlot(
  text: string | undefined,
  schedulePath: string,
  slot: "daily" | "weekly",
): string | undefined {
  if (text === undefined) {
    return undefined;
  }
  const auditsPath = `${schedulePath}.audits`;
  const updated = stripPair(text, `${auditsPath}.${slot}`);
  if (updated === text) {
    return text;
  }
  return isEmptyContainer(updated, auditsPath) ? stripPair(updated, auditsPath) : updated;
}

/** The file without the time of day at the setting (pruning empty audit containers), and nothing else changed. */
export function withoutTime(text: string | undefined, setting: string): string | undefined {
  if (text === undefined) {
    return text;
  }
  const updated = stripPair(text, setting);
  if (updated === text) {
    return text;
  }
  const match = AUDIT_TIME.exec(setting);
  const slot = match?.[2] === undefined ? undefined : auditSlotOf(match[2]);
  if (match?.[1] === undefined || slot === undefined) {
    return updated;
  }
  const [, schedulePath] = match;
  const slotPath = `${schedulePath}.audits.${slot}`;
  return isEmptyContainer(updated, slotPath)
    ? withoutAuditSlot(updated, schedulePath, slot)
    : updated;
}

const HistoryBlock = Type.Record(Type.String(), Type.Unknown());

/** Updates the history floor and advances the first available day if needed. */
export function withHistoryFloor(
  text: string | undefined,
  source: Placement,
  first: string,
  cutoff: string,
): { readonly next: string; readonly text: string } {
  const block = sourceBlock(text, source.path);
  if (!Value.Check(HistoryBlock, block) || block["history_start"] !== first) {
    throw new CommandError(
      "conflict",
      "The source's history settings changed. Preview the trim again.",
    );
  }
  const saved = block["retain_from"];
  if (Value.Check(Day, saved) && cutoff < saved) {
    throw new CommandError("invalid_input", "A history trim cannot lower the saved cutoff.");
  }
  const next = first > cutoff ? first : cutoff;
  checkBlock(source, { ...block, history_start: next, retain_from: cutoff });
  const doc = parseDocument(text ?? "");
  doc.setIn([...source.path, "retain_from"], cutoff);
  doc.setIn([...source.path, "history_start"], next);
  return { next, text: doc.toString() };
}
