import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml";
import { isRecord } from "../json.ts";
import { listed } from "../listed.ts";
import { newSubjectId, subjectIdOf } from "../repo/subject.ts";
import { metaSplices, setMeta, startOf } from "./key-splices.ts";
import { cubesIn, type ModelMember } from "./model.ts";
import { applySplices, unreadable, type MemberList, type Splice } from "./write.ts";

const KEY = "subject_id";
const lists: MemberList[] = ["measures", "dimensions", "segments"];

/** Whatever a member holds in place of its ID, valid or not. */
export function stored({ meta }: ModelMember): unknown {
  return isRecord(meta) ? meta[KEY] : undefined;
}

/** Compare installed references to their shipped text. Only ignore IDs on actual members,
 * never matching lines inside a SQL block, nor any other metadata. */
export function withoutAddedIds(text: string): string {
  if (!text.includes(KEY)) {
    return text;
  }
  const doc = parseDocument(text);
  const cubes = doc.get("cubes", true);
  if (doc.errors.length || !isSeq(cubes)) {
    return text;
  }
  const splices: Splice[] = [];
  for (const cube of cubes.items) {
    if (isMap(cube)) {
      for (const list of lists) {
        const members = cube.get(list, true);
        if (isSeq(members)) {
          splices.push(...members.items.flatMap((member) => idBlock(text, member)));
        }
      }
    }
  }
  return applySplices(text, splices);
}

function idBlock(text: string, member: unknown): Splice[] {
  if (!isMap(member) || member.flow === true) {
    return [];
  }
  const meta = member.get("meta", true);
  if (
    !isMap(meta) ||
    meta.flow === true ||
    meta.items.length !== 1 ||
    subjectIdOf(meta.get(KEY)) === undefined
  ) {
    return [];
  }
  return metaSplices(text, member, { [KEY]: undefined });
}

export function memberId(member: ModelMember): string | undefined {
  return subjectIdOf(stored(member));
}

/** Add inside a flow map without printing its existing keys, comments or quotes again. */
function insertId(text: string, item: YAMLMap, id: string): Splice[] {
  const meta = item.get("meta", true);
  if (meta !== undefined && !isMap(meta)) {
    throw unreadable("has non-mapping member metadata");
  }
  const map = meta ?? item;
  if (map.flow === true) {
    const entry = `${KEY}: ${id}`;
    return [
      {
        at: startOf(map) + 1,
        drop: 0,
        text: ` ${meta ? entry : `meta: { ${entry} }`}${map.items.length ? "," : ""}`,
      },
    ];
  }
  return metaSplices(text, item, { [KEY]: id }).map((splice) => {
    const gap = splice.at === text.length && !text.endsWith("\n") ? "\n" : "";
    return { ...splice, text: gap + splice.text };
  });
}

function writeId(text: string, item: unknown, id: string): Splice[] {
  if (!isMap(item)) {
    throw unreadable("has a member that isn't a mapping");
  }
  const value = item.getIn(["meta", KEY], true);
  if (value === undefined) {
    const splices = insertId(text, item, id);
    setMeta(item, { [KEY]: id });
    return splices;
  }
  if (!isScalar(value) || !value.range) {
    throw unreadable("has a non-scalar member ID");
  }
  const [at, end] = value.range;
  value.value = id;
  return [{ at, drop: end - at, text: id }];
}

/** One member of a file, with its ID as the text holds it, valid or not. */
interface Place {
  readonly name: string;
  readonly list: MemberList;
  readonly index: number;
  readonly position: number;
  readonly id: unknown;
}

type Places = ReadonlyMap<string, Place>;

/** Every member, by the list and name that hold it. */
function placesIn(file: string, text: string): Places {
  const places = new Map<string, Place>();
  for (const [index, { cube }] of cubesIn(file, text).entries()) {
    for (const list of lists) {
      for (const [position, member] of (cube[list] ?? []).entries()) {
        const name = `${cube.name}.${member.name}`;
        places.set(`${list} ${name}`, { name, list, index, position, id: stored(member) });
      }
    }
  }
  return places;
}

/** IDs an edit takes from one member and gives to another. A copy leaves its original in place,
 * so it moves nothing. */
function movedIds(prior: Places, next: Places): Set<string> {
  const changed = (from: Places, to: Places): string[] =>
    [...from].flatMap(([place, { id }]) => {
      const valid = subjectIdOf(id);
      return valid === undefined || to.get(place)?.id === valid ? [] : [valid];
    });
  const given = new Set(changed(next, prior));
  return new Set(changed(prior, next).filter((id) => given.has(id)));
}

/** The ID to write for each member that needs one. With no baseline, those that hold nothing. */
function newIds(next: Places, prior: Places | undefined): Map<string, string> {
  const ids = new Map<string, string>();
  const moved = prior === undefined ? new Set<string>() : movedIds(prior, next);
  for (const [place, { id }] of next) {
    const written = prior === undefined ? missingId(id) : idAfterEdit(prior.get(place), id, moved);
    if (written !== undefined) {
      ids.set(place, written);
    }
  }
  return ids;
}

/** Warns when an edit ends a member's identity, since its notes and activity stay with the ID.
 * It writes nothing, so a file whose IDs can't be written still keeps its draft. */
export function identityWarnings(file: string, before: string, text: string): string[] {
  if (!isCubeFile(file)) {
    return [];
  }
  const prior = placesIn(file, before);
  const next = placesIn(file, text);
  const ids = newIds(next, prior);
  const lost = [...prior].filter(
    ([place, { id }]) =>
      id !== undefined &&
      (ids.has(place) ? ids.get(place) !== id : !isDeepStrictEqual(next.get(place)?.id, id)),
  );
  if (lost.length === 0) {
    return [];
  }
  const known = new Set([...prior.values()].map(({ id }) => id));
  const fresh = [...ids].flatMap(([place, id]) =>
    known.has(id) ? [] : (next.get(place)?.name ?? []),
  );
  const given =
    fresh.length === 0
      ? ""
      : ` ${listed(fresh)} ${fresh.length === 1 ? "gets a new identity" : "get new identities"}.`;
  const advice = lost.some(([, { id }]) => subjectIdOf(id) !== undefined)
    ? "To rename a member and keep its links, use model.rename instead."
    : "Its old ID is damaged. To keep the links, put the right ID back in Git instead.";
  return [
    `Existing links to ${listed(lost.map(([, { name }]) => name))}, such as notes and activity, won't open after this change.${given} ${advice}`,
  ];
}

export const isCubeFile = (file: string): boolean => /^model\/cubes\/.*\.ya?ml$/.test(file);

/** Only the explicit backfill supplies no baseline. Ordinary edits leave legacy members alone,
 * carry the live ID through a metadata rewrite, and never accept a copied ID on an addition.
 * When an edit moves an ID between members, neither keeps it: the name and the ID disagree. */
export function withMemberIds(file: string, text: string, before?: string): string {
  const next = placesIn(file, text);
  const ids = newIds(next, before === undefined ? undefined : placesIn(file, before));
  const doc = parseDocument(text);
  const splices: Splice[] = [];
  for (const [place, id] of ids) {
    const at = next.get(place);
    if (at !== undefined) {
      const { index, list, position } = at;
      splices.push(...writeId(text, doc.getIn(["cubes", index, list, position], true), id));
    }
  }
  if (splices.length === 0) {
    return text;
  }
  const changed = applySplices(text, splices);
  const read = parseDocument(changed);
  if (read.errors.length || !isDeepStrictEqual(read.toJS(), doc.toJS())) {
    throw unreadable("cannot safely store member IDs");
  }
  return changed;
}

/** A damaged ID isn't missing. Replacing it would end links that a repair could bring back. */
function missingId(id: unknown): string | undefined {
  return id === undefined ? newSubjectId() : undefined;
}

function idAfterEdit(
  old: Place | undefined,
  id: unknown,
  moved: ReadonlySet<string>,
): string | undefined {
  if (!old) {
    return newSubjectId();
  }
  // By value: a damaged ID may be a list, which each reading of the file makes again.
  if (isDeepStrictEqual(old.id, id)) {
    return undefined;
  }
  const live = subjectIdOf(old.id);
  const conflicts = [live, subjectIdOf(id)].some((each) => each !== undefined && moved.has(each));
  return live === undefined || conflicts ? newSubjectId() : live;
}
