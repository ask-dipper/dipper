// Changes a metric, a segment, or a dimension where it stands in a cube file's text
// (concept/metrics.md#changing-or-removing-one). Each key the draft sets is written over, added,
// or taken out on its own, so a comment, and a key Dipper never writes, stay as a person wrote
// them. The result is read back and compared with what it must say, so a change that would alter
// anything else can't be returned.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import { Value } from "typebox/value";
import { parseDocument, type YAMLMap } from "yaml";
import type { PolicyEntry } from "../model/model.ts";
import {
  byHand,
  insertAfter,
  metaSplices,
  pairOf,
  printPair,
  removeLines,
  replacePair,
  setMeta,
  startOf,
  valueIn,
  type MetaChanges,
} from "./wording-edit.ts";
import {
  applySplices,
  columnOf,
  cubeMap,
  memberNode,
  policySplice,
  printEntry,
  type Measure,
  type MemberList,
  type MemberNode,
  type MemberRef,
  type Splice,
} from "../model/write.ts";

/** The keys a draft of each kind can set. One the draft leaves out is taken off the member. */
const DRAFTED: Record<MemberList, { readonly own: string[]; readonly meta: string[] }> = {
  measures: {
    own: ["title", "description", "sql", "type", "format", "filters"],
    meta: ["icon", "aliases", "better", "agent_note", "unlisted", "copy_of"],
  },
  segments: { own: ["title", "description", "sql"], meta: ["aliases", "agent_note"] },
  // A dimension's pii flag isn't here: a change takes it off only when the draft says so, by
  // giving the key with no value (dimensions/draft.ts).
  dimensions: { own: ["title", "description", "sql", "type"], meta: ["aliases"] },
};

const Keys = Type.Record(Type.String(), Type.Unknown());

/** What a member's or a cube's own keys, and its meta's, must become. Undefined takes a key out. */
export interface Wanted {
  readonly own: MetaChanges;
  readonly meta: MetaChanges;
}

function wanted(list: MemberList, to: Measure): Wanted {
  const { name: _name, meta, ...own } = to;
  // The mark says who added the member, which a change doesn't alter.
  const { made_in_dipper: _mark, ...marked } = Value.Check(Keys, meta) ? meta : {};
  const blank = (keys: readonly string[]): MetaChanges =>
    Object.fromEntries(keys.map((key) => [key, undefined]));
  return {
    own: { ...blank(DRAFTED[list].own), ...own },
    meta: { ...blank(DRAFTED[list].meta), ...marked },
  };
}

/**
 * The file's text with the cube's member changed to say what `to` says. With `policy`, the cube's
 * access policy is written as given. Throws invalid_file where the cube has no such member or the
 * file isn't laid out in a way Dipper can edit.
 */
export function editMember(
  text: string,
  ref: MemberRef,
  to: Measure,
  policy?: readonly PolicyEntry[],
): string {
  const { cube, item } = memberNode(text, ref);
  if (item.flow === true) {
    throw byHand(`writes ${ref.name} on one line`);
  }
  const splices = keySplices(text, item, memberNode(text, ref), wanted(ref.place.list, to));
  return applySplices(text, [
    ...splices,
    ...(policy === undefined ? [] : [policySplice(text, cube, policy)]),
  ]);
}

/**
 * The file's text with the cube's own keys, and its meta's, as given: a value sets a key and
 * undefined takes it out. Its members, its policy, and every other line stay. Throws invalid_file
 * where the file has no such cube or isn't laid out in a way Dipper can edit.
 */
export function editCube(text: string, cubeName: string, to: Wanted): string {
  const { item } = cubeMap(text, cubeName);
  if (item.flow === true) {
    throw byHand(`writes ${cubeName} on one line`);
  }
  return applySplices(text, keySplices(text, item, cubeMap(text, cubeName), to));
}

/**
 * The splices that make a member or a cube say what is wanted. `again` is the same node read a
 * second time, which is changed to what the file must read as after, and compared with it.
 */
function keySplices(
  text: string,
  item: YAMLMap,
  again: Omit<MemberNode, "cube">,
  { own, meta }: Wanted,
): Splice[] {
  const splices = [...ownSplices(text, item, own), ...metaSplices(text, item, meta)];
  for (const [key, value] of Object.entries(own)) {
    if (value === undefined) {
      again.item.delete(key);
    } else {
      again.item.set(key, again.doc.createNode(value));
    }
  }
  setMeta(again.item, meta);
  if (!isDeepStrictEqual(parseDocument(applySplices(text, splices)).toJS(), again.doc.toJS())) {
    throw byHand("is laid out in a way Dipper can't edit safely");
  }
  return splices;
}

/** Each of the member's own keys written over, added after the key before it, or taken out. */
function ownSplices(text: string, item: YAMLMap, own: MetaChanges): Splice[] {
  const set: Splice[] = [];
  const added: Splice[] = [];
  const removed: Splice[] = [];
  let before = pairOf(item, "name");
  for (const [key, value] of Object.entries(own)) {
    const pair = pairOf(item, key);
    if (value === undefined) {
      removed.push(...(pair === undefined ? [] : [removeLines(text, pair)]));
    } else if (pair !== undefined) {
      before = pair;
      if (!isDeepStrictEqual(valueIn(item, key), value)) {
        const column = columnOf(text, startOf(pair.key));
        set.push(replacePair(text, pair, printPair(key, value, column).trimStart()));
      }
    } else if (before === undefined) {
      throw byHand("has a member with no name");
    } else {
      const column = columnOf(text, startOf(before.key));
      added.push(insertAfter(text, before.value, printPair(key, value, column)));
    }
  }
  // Lines taken out go last, so a line added where one starts is put before it, not lost with it.
  return [...set, ...added, ...removed];
}

/** The access policy as a cube file holds it, one line to a group. */
export const printPolicy = (policy: readonly PolicyEntry[]): string =>
  policy.map(printEntry).join("");

/**
 * The file's text with the cube's access policy written as given, and every other line as it was.
 * Throws invalid_file where the file has no such cube or isn't laid out in a way Dipper can edit.
 */
export function editPolicy(text: string, cubeName: string, policy: readonly PolicyEntry[]): string {
  const { item } = cubeMap(text, cubeName);
  if (item.flow === true) {
    throw byHand(`writes ${cubeName} on one line`);
  }
  const changed = applySplices(text, [policySplice(text, item, policy)]);
  const again = cubeMap(text, cubeName);
  again.item.set("access_policy", parseDocument(printPolicy(policy)).contents);
  if (!isDeepStrictEqual(parseDocument(changed).toJS(), again.doc.toJS())) {
    throw byHand("is laid out in a way Dipper can't edit safely");
  }
  return changed;
}

/**
 * The file's text with only these of the member's own keys changed: a value sets a key and
 * undefined takes it out. Every other line of the member stays.
 */
export function setMemberKeys(text: string, ref: MemberRef, own: MetaChanges): string {
  const { item } = memberNode(text, ref);
  if (item.flow === true) {
    throw byHand(`writes ${ref.name} on one line`);
  }
  return applySplices(text, keySplices(text, item, memberNode(text, ref), { own, meta: {} }));
}
