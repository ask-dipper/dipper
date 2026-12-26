// The splices that set, add, and take out keys of a member or a cube in its file's text, and of its
// meta. Like write.ts, the text is spliced, not printed again, so every line a change doesn't
// touch stays as it was.
import { isDeepStrictEqual } from "node:util";
import { Document, isMap, isNode, isScalar, isSeq, type Pair, type YAMLMap } from "yaml";
import type { CommandError } from "../errors.ts";
import { block, columnOf, unreadable, type Splice } from "./write.ts";
import { lineEnd, WRITTEN_OUT } from "../repo/yaml-print.ts";

/** The keys to set, or to remove where the value is undefined. */
export type MetaChanges = Readonly<Record<string, unknown>>;

/** The widest a line Dipper writes gets, as in write.ts. */
const LINE_WIDTH = 96;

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
  const printed = new Document({ [key]: value }, WRITTEN_OUT).toString({
    lineWidth: LINE_WIDTH - column,
  });
  return block(printed, column);
}

/** A list or a map on one line, as the model's files write aliases. */
function flow(value: unknown): string {
  const doc = new Document(value, WRITTEN_OUT);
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
