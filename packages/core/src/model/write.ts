// Changes a model file's text: adds and drops members, joins, and cubes, swaps names, and rewrites
// a cube's access policy. The text is spliced, not printed again, so every line the change doesn't
// touch stays as it was, comments and folded text included.
import { Document, isMap, isScalar, isSeq, parseDocument, type YAMLMap, type YAMLSeq } from "yaml";
import { CommandError } from "../errors.ts";
import type { PolicyEntry } from "./model.ts";

/** A measure as Cube's YAML takes it, in the order its keys are written. */
export type Measure = Readonly<Record<string, unknown>>;

export interface Splice {
  readonly at: number;
  /** How much of the text the new text replaces. */
  readonly drop: number;
  readonly text: string;
}

/** The lists of a cube Dipper adds to: its metrics, its segments, and its dimensions. */
export type MemberList = "measures" | "segments" | "dimensions";

/** Where a new member goes: the cube, and which of its lists. */
export interface Place {
  readonly cube: string;
  readonly list: MemberList;
}

/**
 * The file's text with the member, a measure or a segment, at the end of the cube's list of them. With `policy`, the cube's
 * access policy is written as given. Throws invalid_file where the file isn't laid out as a block
 * list Dipper can add to.
 */
export function addMember(
  text: string,
  { cube: cubeName, list }: Place,
  measure: Measure,
  policy?: readonly PolicyEntry[],
): string {
  const cube = cubeNode(text, cubeName);
  const splices = [
    memberSplice(text, cube, list, measure),
    ...(policy === undefined ? [] : [policySplice(text, cube, policy)]),
  ];
  return applySplices(text, splices);
}

/** The file's text with a join to another cube at the end of the cube's joins. */
export function addJoin(text: string, cubeName: string, join: Measure): string {
  return applySplices(text, [memberSplice(text, cubeNode(text, cubeName), "joins", join)]);
}

/** The file's text without the cube's join to the cube of this name. */
export function dropJoin(text: string, cubeName: string, to: string): string {
  return applySplices(text, [dropSplice(text, findItem(cubeNode(text, cubeName), "joins", to))]);
}

/** A member of a cube by where it is and its name there. */
export interface MemberRef {
  readonly place: Place;
  readonly name: string;
}

/**
 * The file's text with the cube's member of this name taken out. With `policy`, the cube's access
 * policy is written as given. A list left with no member goes with its key. Throws invalid_file
 * where the cube has no such member, or its list isn't one Dipper can change.
 */
export function dropMember(text: string, ref: MemberRef, policy?: readonly PolicyEntry[]): string {
  const cube = cubeNode(text, ref.place.cube);
  const splices = [
    dropSplice(text, findItem(cube, ref.place.list, ref.name)),
    ...(policy === undefined ? [] : [policySplice(text, cube, policy)]),
  ];
  return applySplices(text, splices);
}

/** The member as the file's YAML holds it, with its cube. Throws invalid_file where it has none. */
export function memberNode(text: string, { place, name }: MemberRef): MemberNode {
  const doc = parseDocument(text);
  const cube = cubeIn(doc, place.cube);
  return { doc, cube, item: findItem(cube, place.list, name).item };
}

export interface MemberNode {
  readonly doc: Document;
  readonly cube: YAMLMap;
  readonly item: YAMLMap;
}

/** Where the line an offset is on starts. */
const lineStart = (text: string, offset: number): number => text.lastIndexOf("\n", offset - 1) + 1;

/** One member of a cube's list, with the list and the key the list is written under. */
interface Found {
  readonly key: unknown;
  readonly items: YAMLSeq;
  readonly item: YAMLMap;
}

function findItem(cube: YAMLMap, list: string, name: string): Found {
  const pair = cube.items.find(({ key }) => isScalar(key) && key.value === list);
  const items = pair?.value;
  if (pair !== undefined && isSeq(items) && items.flow !== true) {
    const item = items.items.find((each) => isMap(each) && each.get("name") === name);
    if (isMap(item)) {
      return { key: pair.key, items, item };
    }
  }
  throw unreadable(`has no ${name} in its ${list}, written as a list with one to a line`);
}

/** The splice that removes one item of a cube's list, or the whole list with it. */
function dropSplice(text: string, { key, items, item }: Found): Splice {
  // The last one takes the list's key with it: Cube doesn't read a list with nothing in it.
  const keyAt = isScalar(key) ? key.range?.[0] : undefined;
  const from = items.items.length === 1 && keyAt !== undefined ? keyAt : startOf(item);
  const at = lineStart(text, from);
  return { at, drop: lineEnd(text, item) - at, text: "" };
}

/** The text with every splice made. */
export function applySplices(text: string, splices: readonly Splice[]): string {
  // Later splices first, so an earlier one's place doesn't move. Of two at one place, the later
  // in the list goes in first, so their texts stay in the list's order.
  return splices
    .map((splice, index) => ({ ...splice, index }))
    .toSorted((a, b) => b.at - a.at || b.index - a.index)
    .reduce((out, { at, drop, text: put }) => out.slice(0, at) + put + out.slice(at + drop), text);
}

/**
 * The splice that writes the scalar as `to`, when it holds `from`. Nothing for any other node, so
 * a name is only ever swapped where the file still says the old one.
 */
export function swap(node: unknown, from: string, to: string): Splice[] {
  const range = isScalar(node) && node.value === from ? node.range : undefined;
  if (!range) {
    return [];
  }
  const [at, end] = range;
  return [{ at, drop: end - at, text: to }];
}

/** The measure as it is written in the file, with no indent. */
export function printMeasure(measure: Measure): string {
  const doc = new Document(measure);
  const { contents } = doc;
  if (isMap(contents)) {
    const aliases = contents.getIn(["meta", "aliases"], true);
    if (isSeq(aliases)) {
      aliases.flow = true;
    }
  }
  return doc.toString({ lineWidth: 96, flowCollectionPadding: false });
}

function cubeNode(text: string, cubeName: string): YAMLMap {
  return cubeIn(parseDocument(text), cubeName);
}

/** The cube as the file's YAML holds it. Throws invalid_file where it has none by the name. */
export function cubeMap(text: string, cubeName: string): Omit<MemberNode, "cube"> {
  const doc = parseDocument(text);
  return { doc, item: cubeIn(doc, cubeName) };
}

/**
 * The file's text with the cube of this name taken out, with the comment lines written above it,
 * or undefined when it is the file's only cube, so the file goes with it. Throws invalid_file
 * where the file has no such cube, or doesn't write its cubes as a list with one to a line.
 */
export function dropCube(text: string, cubeName: string): string | undefined {
  const cubes = parseDocument(text).get("cubes", true);
  const index = isSeq(cubes)
    ? cubes.items.findIndex((item) => isMap(item) && item.get("name") === cubeName)
    : -1;
  const item = isSeq(cubes) ? cubes.items[index] : undefined;
  if (!isSeq(cubes) || !isMap(item) || cubes.flow === true) {
    throw unreadable(`has no cube named ${cubeName}, written in a list with one to a line`);
  }
  if (cubes.items.length === 1) {
    return undefined;
  }
  const before = cubes.items[index - 1];
  // What is written between the cube before it and this one is this one's own comment.
  const at = isMap(before) ? lineEnd(text, before) : lineStart(text, startOf(item));
  return applySplices(text, [{ at, drop: lineEnd(text, item) - at, text: "" }]);
}

function cubeIn(doc: Document, cubeName: string): YAMLMap {
  const cubes = doc.get("cubes", true);
  const found = isSeq(cubes)
    ? cubes.items.find((item) => isMap(item) && item.get("name") === cubeName)
    : undefined;
  if (!isMap(found)) {
    throw unreadable(`has no cube named ${cubeName}`);
  }
  return found;
}

function memberSplice(text: string, cube: YAMLMap, list: string, measure: Measure): Splice {
  const measures = cube.get(list, true);
  const item = listItem(printMeasure(measure));
  if (measures === undefined) {
    const indent = keyIndent(text, cube);
    return after(text, cube, block(`${list}:\n${indentBy(item, 2)}`, indent));
  }
  if (!isSeq(measures) || measures.flow === true || measures.items.length === 0) {
    throw unreadable(`doesn't write the cube's ${list} as a list with one to a line`);
  }
  return after(text, measures, block(item, columnOf(text, startOf(measures))));
}

/** The splice that writes the cube's access policy as given. */
export function policySplice(text: string, cube: YAMLMap, policy: readonly PolicyEntry[]): Splice {
  const printed = policy.map(printEntry).join("");
  const existing = cube.get("access_policy", true);
  if (existing === undefined) {
    const indent = keyIndent(text, cube);
    return after(text, cube, block(`access_policy:\n${indentBy(printed, 2)}`, indent));
  }
  if (!isSeq(existing) || existing.flow === true || !isPlain(existing)) {
    throw unreadable(
      "has an access policy with more than groups and member_level, which Dipper can't rewrite. Add the metric in the model by hand",
    );
  }
  const at = startOf(existing);
  const end = lineEnd(text, existing);
  // The list's first line keeps the indent it already has.
  const put = block(printed, columnOf(text, at)).trimStart();
  return { at, drop: end - at, text: put };
}

/** Whether every entry holds only a group and the members it includes and excludes. */
function isPlain(policy: YAMLSeq): boolean {
  return policy.items.every((entry) => {
    if (!isMap(entry)) {
      return false;
    }
    const level = entry.get("member_level", true);
    const keys = (map: YAMLMap): string[] =>
      map.items.map(({ key }) => (isScalar(key) ? String(key.value) : ""));
    return (
      keys(entry).every((key) => key === "group" || key === "member_level") &&
      (level === undefined ||
        (isMap(level) && keys(level).every((key) => key === "includes" || key === "excludes")))
    );
  });
}

/** One policy entry as a list item, written the way the model's files write them. */
export function printEntry({ group = "", member_level: level }: PolicyEntry): string {
  const { includes = "*", excludes } = level ?? {};
  const parts = [
    `includes: ${includes === "*" ? '"*"' : `[${includes.map(scalar).join(", ")}]`}`,
    ...(excludes === undefined || excludes.length === 0
      ? []
      : [`excludes: [${excludes.map(scalar).join(", ")}]`]),
  ];
  return `- group: ${scalar(group)}\n  member_level: { ${parts.join(", ")} }\n`;
}

/** A name as YAML reads it back: as it is when it is a plain word, quoted otherwise. */
function scalar(name: string): string {
  return /^[A-Za-z_][\w-]*$/.test(name) ? name : JSON.stringify(name);
}

/** Text as one item of a block list: "- " before its first line, two spaces before the rest. */
function listItem(printed: string): string {
  return `- ${indentBy(printed, 2).slice(2)}`;
}

function indentBy(lines: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return lines.replace(/^(?=.)/gm, pad);
}

/** Lines indented to a column, ending in one newline. */
export function block(lines: string, column: number): string {
  return `${indentBy(lines.trimEnd(), column)}\n`;
}

/** A splice that puts whole lines after the node's last line. */
function after(text: string, node: YAMLMap | YAMLSeq, lines: string): Splice {
  const end = lineEnd(text, node);
  // A file whose last line has no newline gets one before the new lines.
  const gap = end === text.length && !text.endsWith("\n") ? "\n" : "";
  return { at: end, drop: 0, text: gap + lines };
}

/** A part of the file's YAML, with where its text starts and ends. */
export interface Ranged {
  readonly range?: readonly number[] | null;
}

/** Where the line that holds the node's last character ends, past its newline. */
export function lineEnd(text: string, node: Ranged): number {
  let last = node.range?.[1] ?? text.length;
  while (last > 0 && /\s/.test(text.charAt(last - 1))) {
    last -= 1;
  }
  const newline = text.indexOf("\n", last);
  return newline === -1 ? text.length : newline + 1;
}

function startOf(node: YAMLMap | YAMLSeq): number {
  const start = node.range?.[0];
  if (start === undefined) {
    throw unreadable("can't be placed in its text");
  }
  return start;
}

export function columnOf(text: string, offset: number): number {
  return offset - (text.lastIndexOf("\n", offset - 1) + 1);
}

/** The column the cube's keys start at. */
function keyIndent(text: string, cube: YAMLMap): number {
  return columnOf(text, startOf(cube));
}

export function unreadable(why: string): CommandError {
  return new CommandError("invalid_file", `The cube's file ${why}.`);
}
