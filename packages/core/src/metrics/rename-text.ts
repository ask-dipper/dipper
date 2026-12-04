// A model file's text with a metric, a segment, or a dimension under a new name
// (concept/metrics.md#renaming-one). Each name is swapped in place, so every other character of
// the file stays.
import { isMap, isScalar, isSeq, type Scalar, type YAMLMap } from "yaml";
import {
  dottedMemberPattern,
  ownBracedPattern,
  ownCubeDotPattern,
  renameMemberInText,
  type MemberTarget,
} from "../model/refs.ts";
import {
  applySplices,
  cubeMap,
  memberNode,
  swap,
  unreadable,
  type MemberRef,
  type Splice,
} from "../model/write.ts";

/** Every scalar a list or a single value holds, when it is the name. */
function named(node: unknown, name: string): Scalar[] {
  const items = isSeq(node) ? node.items : [node];
  return items.filter((item) => isScalar(item)).filter((item) => item.value === name);
}

/** Where the cube's access policy names the member among those a group sees or doesn't. */
function inPolicy(cube: YAMLMap, name: string): Scalar[] {
  const policy = cube.get("access_policy", true);
  const entries = isSeq(policy) ? policy.items : [];
  return entries.flatMap((entry) => {
    const level = isMap(entry) ? entry.get("member_level", true) : undefined;
    return isMap(level)
      ? [...named(level.get("includes", true), name), ...named(level.get("excludes", true), name)]
      : [];
  });
}

/** Where the cube's meta names the member as the date its metrics are counted by. */
function asDate(cube: YAMLMap, name: string): Scalar[] {
  const meta = cube.get("meta", true);
  return isMap(meta) ? named(meta.get("date", true), name) : [];
}

/** A splice for each match of the pattern from `from` up to `to` in the text. */
function matches(
  text: string,
  pattern: RegExp,
  [from, to]: readonly [number, number],
  put: string,
) {
  return [...text.slice(from, to).matchAll(pattern)].map((match): Splice => ({
    at: from + match.index,
    drop: match[0].length,
    text: put,
  }));
}

/**
 * The home cube's file with the member renamed: its own name, the access policy's lists, the
 * cube's date, and the SQL of the cube's other members, which names it as {name}, {CUBE.name}, or
 * by its full name. Throws invalid_file where the cube or the member can't be found in the text.
 */
export function renameMemberIn(
  text: string,
  ref: MemberRef,
  to: string,
  granularities?: readonly string[],
): string {
  const { cube, item } = memberNode(text, ref);
  const { place, name } = ref;
  const range = cubeMap(text, place.cube).item.range;
  if (!range) {
    throw unreadable("can't be placed in its text");
  }
  const within: readonly [number, number] = [range[0], range[1]];
  const dates = place.list === "dimensions" ? asDate(cube, name) : [];
  const target: MemberTarget = {
    cube: place.cube,
    member: name,
    ...(granularities === undefined ? {} : { granularities }),
  };
  return applySplices(text, [
    ...swap(item.get("name", true), name, to),
    ...[...inPolicy(cube, name), ...dates].flatMap((node) => swap(node, name, to)),
    ...matches(text, ownBracedPattern(name, "g"), within, `{${to}}`),
    ...matches(text, ownCubeDotPattern(name, "g"), within, `CUBE.${to}`),
    ...matches(text, dottedMemberPattern(target, "g"), [0, text.length], `${place.cube}.${to}`),
  ]);
}

/** Any other file's text with the member's full name, granularity keys, and derived SQL rewritten. */
export function renameIn(text: string, target: MemberTarget, to: string): string {
  return renameMemberInText(text, target, to);
}
