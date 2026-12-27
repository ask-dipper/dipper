import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml";
import { isRecord } from "../json.ts";
import { listed } from "../listed.ts";
import { newSubjectId, subjectIdOf } from "../repo/subject.ts";
import { metaSplices, setMeta, startOf } from "./key-splices.ts";
import { cubesIn, type ModelCube, type ModelMember } from "./model.ts";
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

interface Held {
  readonly name: string;
  readonly id: unknown;
}

/** What each member holds as its ID, valid or not, by the cube, list and name that hold it. */
function idsByPlace(file: string, text: string): Map<string, Held> {
  const places = new Map<string, Held>();
  for (const { cube } of cubesIn(file, text)) {
    for (const list of lists) {
      for (const member of cube[list] ?? []) {
        const id = stored(member);
        if (id !== undefined) {
          const name = `${cube.name}.${member.name}`;
          places.set(`${list} ${name}`, { name, id });
        }
      }
    }
  }
  return places;
}

/** IDs an edit takes from one member and gives to another. A copy leaves its original in place,
 * so it moves nothing. */
function movedIds(file: string, before: string, text: string): Set<unknown> {
  const prior = idsByPlace(file, before);
  const next = idsByPlace(file, text);
  const given = new Set(
    [...next].filter(([place, { id }]) => prior.get(place)?.id !== id).map(([, { id }]) => id),
  );
  const taken = [...prior].filter(([place, { id }]) => next.get(place)?.id !== id);
  return new Set(taken.map(([, { id }]) => id).filter((id) => given.has(id)));
}

/** Warns when an edit ends a member's identity, since its notes and activity stay with the ID. */
export function identityWarnings(file: string, before: string, text: string): string[] {
  if (!isCubeFile(file)) {
    return [];
  }
  const prior = idsByPlace(file, before);
  const next = idsByPlace(file, withMemberIds(file, text, before));
  const lost = [...prior].filter(([place, { id }]) => next.get(place)?.id !== id);
  if (lost.length === 0) {
    return [];
  }
  const known = new Set([...prior.values()].map(({ id }) => id));
  const fresh = [...next.values()].filter(({ id }) => !known.has(id)).map(({ name }) => name);
  const given =
    fresh.length === 0
      ? ""
      : ` ${listed(fresh)} ${fresh.length === 1 ? "gets a new identity" : "get new identities"}.`;
  return [
    `Existing links to ${listed(lost.map(([, { name }]) => name))}, such as notes and activity, won't open after this change.${given} To rename a member and keep its links, use model.rename instead.`,
  ];
}

export const isCubeFile = (file: string): boolean => /^model\/cubes\/.*\.ya?ml$/.test(file);

/** Only the explicit backfill supplies no baseline. Ordinary edits leave legacy members alone,
 * carry the live ID through a metadata rewrite, and never accept a copied ID on an addition.
 * When an edit moves an ID between members, neither keeps it: the name and the ID disagree. */
export function withMemberIds(file: string, text: string, before?: string): string {
  const prior =
    before === undefined
      ? undefined
      : new Map(cubesIn(file, before).map(({ cube }) => [cube.name, cube]));
  const doc = parseDocument(text);
  const splices: Splice[] = [];
  const moved = before === undefined ? new Set() : movedIds(file, before, text);
  for (const [index, { cube }] of cubesIn(file, text).entries()) {
    for (const { list, position, id } of assignments(cube, prior, moved)) {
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

function* assignments(
  cube: ModelCube,
  prior: ReadonlyMap<string, ModelCube> | undefined,
  moved: ReadonlySet<unknown>,
) {
  const original = prior?.get(cube.name);
  for (const list of lists) {
    const previous = new Map(original?.[list]?.map((member) => [member.name, member]));
    for (const [position, member] of (cube[list] ?? []).entries()) {
      const id =
        prior === undefined
          ? missingId(member)
          : idAfterEdit(previous.get(member.name), member, moved);
      if (id !== undefined) {
        yield { list, position, id };
      }
    }
  }
}

/** A damaged ID isn't missing. Replacing it would end links that a repair could bring back. */
function missingId(member: ModelMember): string | undefined {
  return stored(member) === undefined ? newSubjectId() : undefined;
}

function idAfterEdit(
  old: ModelMember | undefined,
  member: ModelMember,
  moved: ReadonlySet<unknown>,
): string | undefined {
  if (!old) {
    return newSubjectId();
  }
  if (stored(old) === stored(member)) {
    return undefined;
  }
  const live = memberId(old);
  const conflicts = [live, memberId(member)].some((id) => id !== undefined && moved.has(id));
  return live === undefined || conflicts ? newSubjectId() : live;
}
