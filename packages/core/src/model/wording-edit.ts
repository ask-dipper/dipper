// Sets a metric's title, description, aliases, and icon in a cube file's text (concept/metrics.md#metrics-page).
// Like write.ts, the text is spliced, not printed again, so every line the change doesn't touch
// stays as it was. The result is then read back and compared with the file as it was, so a change
// that would alter anything else can't be returned.
import { isDeepStrictEqual } from "node:util";
import {
  Document,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  type Pair,
  type YAMLMap,
} from "yaml";
import type { CommandError } from "../errors.ts";
import { applySplices, block, columnOf, unreadable, type Splice } from "./write.ts";
import { lineEnd } from "../repo/yaml-print.ts";

/** What people read about a metric that isn't its calculation. */
export interface Wording {
  readonly title: string;
  readonly description: string;
  /** Other words people use for it. None removes the key. */
  readonly aliases: readonly string[];
  /** A Lucide icon's name. Left out, the icon stays as it is. */
  readonly icon?: string | undefined;
  /** Hidden by default from browsing and discovery. Left out, stays as it is; false removes it. */
  readonly unlisted?: boolean | undefined;
}

/** A measure by its cube's name and its own, as the file writes them. */
export interface MeasureRef {
  readonly cube: string;
  readonly measure: string;
}

/** The keys of a measure's meta to set, or to remove where the value is undefined. */
export type MetaChanges = Readonly<Record<string, unknown>>;

/** The widest a line Dipper writes gets, as in write.ts. */
const LINE_WIDTH = 96;

/**
 * The file's text with the measure's wording as given. Throws invalid_file where the file doesn't
 * hold the measure or isn't laid out in a way Dipper can edit.
 */
export function setWording(text: string, ref: MeasureRef, wording: Wording): string {
  const measure = measureIn(parseDocument(text), ref);
  if (measure.flow === true) {
    throw byHand("writes the metric on one line");
  }
  const after = applySplices(text, [
    ...textSplices(text, measure, { key: "title", value: wording.title, after: ["name"] }),
    ...textSplices(text, measure, {
      key: "description",
      value: wording.description,
      after: ["title", "name"],
    }),
    ...metaSplices(text, measure, metaChanges(wording)),
  ]);
  if (!isDeepStrictEqual(parseDocument(after).toJS(), expected(text, ref, wording))) {
    throw byHand("is laid out in a way Dipper can't edit safely");
  }
  return after;
}

function metaChanges({ aliases, icon, unlisted }: Wording): MetaChanges {
  return {
    aliases: aliases.length === 0 ? undefined : [...aliases],
    ...(icon === undefined ? {} : { icon }),
    ...(unlisted === undefined ? {} : { unlisted: unlisted ? true : undefined }),
  };
}

/** What the file must read as after the change: as before, but for the measure's wording. */
function expected(text: string, ref: MeasureRef, wording: Wording): unknown {
  const doc = parseDocument(text);
  const measure = measureIn(doc, ref);
  measure.set("title", wording.title);
  measure.set("description", wording.description);
  setMeta(measure, metaChanges(wording));
  return doc.toJS();
}

/** Sets and removes the keys of a member's meta, and removes a meta left with none. */
export function setMeta(member: YAMLMap, changes: MetaChanges): void {
  for (const [key, value] of Object.entries(changes)) {
    if (value !== undefined) {
      member.setIn(["meta", key], value);
    } else if (member.hasIn(["meta", key])) {
      member.deleteIn(["meta", key]);
    }
  }
  const meta = member.get("meta", true);
  if (isMap(meta) && meta.items.length === 0) {
    member.delete("meta");
  }
}

function measureIn(doc: Document, { cube, measure }: MeasureRef): YAMLMap {
  const named = (list: unknown, name: string): unknown =>
    isSeq(list) ? list.items.find((item) => isMap(item) && item.get("name") === name) : undefined;
  const found = named(doc.get("cubes", true), cube);
  const measures = isMap(found) ? found.get("measures", true) : undefined;
  const item = named(measures, measure);
  if (!isMap(item)) {
    throw unreadable(`has no metric named ${measure} in a cube named ${cube}`);
  }
  return item;
}

interface TextEdit {
  readonly key: string;
  readonly value: string;
  /** The keys to put a new line after: the first of these the measure has. */
  readonly after: readonly string[];
}

/** Sets one of the measure's own lines of text, such as its title. */
function textSplices(text: string, measure: YAMLMap, { key, value, after }: TextEdit): Splice[] {
  const pair = pairOf(measure, key);
  if (pair === undefined) {
    const before = after.map((name) => pairOf(measure, name)).find((one) => one !== undefined);
    if (before === undefined) {
      throw byHand("has a metric with no name");
    }
    const column = columnOf(text, startOf(before.key));
    return [insertAfter(text, before.value, printPair(key, value, column))];
  }
  if (isScalar(pair.value) && pair.value.value === value) {
    return [];
  }
  const column = columnOf(text, startOf(pair.key));
  return [replacePair(text, pair, printPair(key, value, column).trimStart())];
}

export function metaSplices(text: string, measure: YAMLMap, wanted: MetaChanges): Splice[] {
  const pair = pairOf(measure, "meta");
  const meta = pair?.value;
  if (pair === undefined) {
    const lines = Object.entries(wanted).flatMap(([key, value]) =>
      value === undefined ? [] : [`  ${key}: ${flow(value)}`],
    );
    const column = columnOf(text, startOf(measure));
    return lines.length === 0
      ? []
      : [insertAfter(text, measure, block(["meta:", ...lines].join("\n"), column))];
  }
  if (!isMap(meta)) {
    throw byHand("has a meta that isn't a list of keys");
  }
  const changes = Object.entries(wanted).filter(
    ([key, value]) => !isDeepStrictEqual(valueIn(meta, key), value),
  );
  if (changes.length === 0) {
    return [];
  }
  return meta.flow === true
    ? [flowMetaSplice(text, pair, changes)]
    : blockMetaSplices(text, pair, changes);
}

/** A meta written as `{ better: higher }` is written again whole, on its one line. */
function flowMetaSplice(text: string, pair: Pair, changes: readonly [string, unknown][]): Splice {
  const meta = mapOf(pair.value);
  const next = meta.clone();
  for (const [key, value] of changes) {
    if (value === undefined) {
      next.delete(key);
    } else {
      next.set(key, value);
    }
  }
  if (next.items.length === 0) {
    return removeLines(text, pair);
  }
  const at = startOf(meta);
  return { at, drop: valueEnd(text, meta) - at, text: `{ ${flow(next).slice(1, -1)} }` };
}

/** A meta with a key to a line: each changed key's line is replaced, removed, or added. */
function blockMetaSplices(
  text: string,
  pair: Pair,
  changes: readonly [string, unknown][],
): Splice[] {
  const meta = mapOf(pair.value);
  const removed = changes.filter(([, value]) => value === undefined);
  if (removed.length === changes.length && removed.length === meta.items.length) {
    return [removeLines(text, pair)];
  }
  const added: string[] = [];
  const splices = changes.flatMap(([key, value]): Splice[] => {
    const existing = pairOf(meta, key);
    if (value === undefined) {
      return existing === undefined ? [] : [removeLines(text, existing)];
    }
    if (existing === undefined) {
      added.push(`${key}: ${flow(value)}`);
      return [];
    }
    return [replacePair(text, existing, `${key}: ${flow(value)}`)];
  });
  const column = columnOf(text, startOf(meta));
  return added.length === 0
    ? splices
    : [...splices, insertAfter(text, meta, block(added.join("\n"), column))];
}

function mapOf(value: unknown): YAMLMap {
  if (!isMap(value)) {
    throw byHand("has a meta that isn't a list of keys");
  }
  return value;
}

/** What the meta has under a key now, undefined when it has no such key. */
export function valueIn(meta: YAMLMap, key: string): unknown {
  const value = pairOf(meta, key)?.value;
  const plain: unknown = isNode(value) ? value.toJSON() : undefined;
  return plain;
}

/** The key and its value, at a column: lines after the first are indented to it. */
export function printPair(key: string, value: unknown, column: number): string {
  const printed = new Document({ [key]: value }).toString({ lineWidth: LINE_WIDTH - column });
  return block(printed, column);
}

/** A list or a map on one line, as the model's files write aliases. */
function flow(value: unknown): string {
  const doc = new Document(value);
  if (isMap(doc.contents) || isSeq(doc.contents)) {
    doc.contents.flow = true;
  }
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false }).trimEnd();
}

export function pairOf(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((pair) => isScalar(pair.key) && pair.key.value === key);
}

/** Replaces the key and its value, and leaves a comment after them where it is. */
export function replacePair(text: string, pair: Pair, printed: string): Splice {
  const at = startOf(pair.key);
  return { at, drop: valueEnd(text, pair.value) - at, text: printed.trimEnd() };
}

/** Whole lines, put after the node's last line. */
export function insertAfter(text: string, node: unknown, lines: string): Splice {
  return { at: lineEnd(text, nodeOf(node)), drop: 0, text: lines };
}

/** Removes the lines the key and its value fill. */
export function removeLines(text: string, pair: Pair): Splice {
  const key = startOf(pair.key);
  const at = text.lastIndexOf("\n", key - 1) + 1;
  if (text.slice(at, key).trim() !== "") {
    throw byHand("starts a line with a key Dipper would take out");
  }
  return { at, drop: lineEnd(text, nodeOf(pair.value)) - at, text: "" };
}

function nodeOf(value: unknown): { readonly range?: readonly number[] | null } {
  if (!isNode(value)) {
    throw byHand("can't be placed in its text");
  }
  return value;
}

export function startOf(value: unknown): number {
  const start = nodeOf(value).range?.[0];
  if (start === undefined) {
    throw byHand("can't be placed in its text");
  }
  return start;
}

/** Where the value's own text ends, before any space, newline, or comment after it. */
function valueEnd(text: string, value: unknown): number {
  let end = nodeOf(value).range?.[1] ?? startOf(value);
  while (end > 0 && /\s/.test(text.charAt(end - 1))) {
    end -= 1;
  }
  return end;
}

export function byHand(why: string): CommandError {
  return unreadable(`${why}. Change it with cube.edit, which changes the file itself`);
}
