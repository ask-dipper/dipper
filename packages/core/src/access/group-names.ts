// Where a client repo's files name a group, and how a rename or a removal changes each one
// (concept/access.md#renaming-and-removing-a-group). A rename swaps each name in place, so every
// other character of the file stays. A removal takes the group out of every list that names it,
// and drops a cube's access policy line for it, and is refused where that would leave an event, a
// skill, or a cube or view with no group at all, since none of those has a safe empty meaning.
import {
  isMap,
  isPair,
  isScalar,
  isSeq,
  parseDocument,
  visit,
  type Document,
  type Scalar,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";
import { CommandError } from "../errors.ts";
import { lineEnd } from "../model/write.ts";
import { printYaml } from "../repo/yaml-print.ts";

/**
 * What a file is, which decides where in it a group is named. "scopes" is access.yaml read for a
 * scope: people's and groups' scopes, and the scope's own entry.
 */
export type GroupFileKind = "access" | "scopes" | "app" | "hub" | "events" | "skill" | "model";

/** Where each kind of file names a group, as dotted paths with * for a list's items. */
const PLACES: Readonly<Record<GroupFileKind, readonly RegExp[]>> = {
  access: [/^people\.\*\.groups\.\*$/, /^groups\.[^.]+#key$/],
  scopes: [/^people\.\*\.scopes\.\*$/, /^groups\.[^.]+\.scopes\.\*$/, /^scopes\.[^.]+#key$/],
  app: [/^access\.groups\.\*$/],
  hub: [/^access\.groups\.\*$/],
  events: [/^\*\.access\.groups\.\*$/],
  skill: [/^access\.groups\.\*$/],
  model: [
    /^(cubes|views)\.\*\.access_policy\.\*\.group$/,
    /^(cubes|views)\.\*\.access_policy\.\*\.groups\.\*$/,
  ],
};

/** The scalar's place in its document, such as people.*.groups.*, from its ancestors. */
function placeOf(path: readonly unknown[], asKey: boolean): string {
  const parts = path.flatMap((node) => {
    if (isSeq(node)) {
      return ["*"];
    }
    if (isPair(node)) {
      return [isScalar(node.key) ? String(node.key.value) : "?"];
    }
    return [];
  });
  return `${parts.join(".")}${asKey ? "#key" : ""}`;
}

/** Every scalar in the document that names the group where the kind of file names groups. */
function namesOf(doc: Document, kind: GroupFileKind, group: string): Scalar[] {
  const found: Scalar[] = [];
  visit(doc, {
    Scalar: (key, node, path) => {
      if (
        node.value === group &&
        PLACES[kind].some((place) => place.test(placeOf(path, key === "key")))
      ) {
        found.push(node);
      }
    },
  });
  return found;
}

/** A SKILL.md's front matter, with where it starts, or the whole text for any other file. */
function yamlPart(
  kind: GroupFileKind,
  text: string,
): { readonly at: number; readonly yaml: string } {
  if (kind !== "skill") {
    return { at: 0, yaml: text };
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match?.[1] === undefined) {
    return { at: 0, yaml: "" };
  }
  return { at: text.indexOf(match[1]), yaml: match[1] };
}

/** Whether the file's text names the group anywhere a group goes. */
export function namesGroup(kind: GroupFileKind, text: string, group: string): boolean {
  return namesOf(parseDocument(yamlPart(kind, text).yaml), kind, group).length > 0;
}

/** The text with each name of the group swapped for its new name, and nothing else changed. */
export function renameGroupIn(kind: GroupFileKind, text: string, from: string, to: string): string {
  const { at, yaml } = yamlPart(kind, text);
  const names = namesOf(parseDocument(yaml), kind, from)
    .map((node) => node.range)
    .filter((range) => range !== null && range !== undefined)
    .toSorted((a, b) => b[0] - a[0]);
  let renamed = text;
  for (const [start, end] of names) {
    renamed = `${renamed.slice(0, at + start)}${to}${renamed.slice(at + end)}`;
  }
  return renamed;
}

/** What a removal makes of one file: its new text, or why the group can't leave it. */
export type Removed = { readonly text: string } | { readonly refused: string };

/** The text without the group, or why it can't go. */
export function removeGroupIn(
  kind: GroupFileKind,
  text: string,
  group: string,
  file: string,
): Removed {
  if (kind === "model") {
    return removeFromModel(text, group, file);
  }
  if (kind === "access" || kind === "scopes") {
    const doc = parseDocument(text);
    dropNames(doc, kind, group);
    return { text: printYaml(doc) };
  }
  return removeFromLists(kind, text, group, file);
}

/** One list that names the group: its place in the text, and the items' texts it keeps. */
interface Naming {
  readonly seq: YAMLSeq;
  readonly kept: readonly Scalar[];
}

/** Every list in the file's YAML that names the group where groups go. */
function namingLists(doc: Document, kind: GroupFileKind, group: string): Naming[] {
  const lists: Naming[] = [];
  visit(doc, {
    Seq: (_key, seq, path) => {
      const place = placeOf([...path, seq], false);
      const named = seq.items.some((item) => isScalar(item) && item.value === group);
      if (named && PLACES[kind].some((each) => each.test(place))) {
        const kept = seq.items.filter((item) => isScalar(item) && item.value !== group);
        lists.push({ seq, kept: kept.filter((item) => isScalar(item)) });
      }
    },
  });
  return lists;
}

/**
 * An app, hub, events.yaml, or SKILL.md without the group in its lists, as splices of the text, so
 * every other line stays as it was. A list on one line is written again without the group; a
 * list with one item to a line loses the group's line. Refused when an event or a skill would be
 * left with no group.
 */
function removeFromLists(kind: GroupFileKind, text: string, group: string, file: string): Removed {
  const { at, yaml } = yamlPart(kind, text);
  const lists = namingLists(parseDocument(yaml), kind, group);
  if (lists.some(({ kept }) => kept.length === 0) && (kind === "events" || kind === "skill")) {
    const what = kind === "events" ? "An event" : "The skill";
    return {
      refused: `${what} in ${file} is only for ${group}. Give it another group or remove it first.`,
    };
  }
  const splices = lists.flatMap(({ seq, kept }) => listSplices(yaml, seq, kept, group));
  let removed = text;
  for (const [start, end, put] of splices.toSorted((a, b) => b[0] - a[0])) {
    removed = `${removed.slice(0, at + start)}${put}${removed.slice(at + end)}`;
  }
  return { text: removed };
}

/** The splices that take the group out of one list: [start, end, new text]. */
function listSplices(
  yaml: string,
  seq: YAMLSeq,
  kept: readonly Scalar[],
  group: string,
): [number, number, string][] {
  const range = seq.range;
  if (range === null || range === undefined) {
    return [];
  }
  if (seq.flow === true || kept.length === 0) {
    const items = kept.map((item) => yaml.slice(item.range?.[0] ?? 0, item.range?.[1] ?? 0));
    return [
      [range[0], seq.flow === true ? range[1] : lineEnd(yaml, seq) - 1, `[${items.join(", ")}]`],
    ];
  }
  return seq.items.flatMap((item): [number, number, string][] =>
    isScalar(item) && item.value === group && item.range
      ? [[yaml.lastIndexOf("\n", item.range[0] - 1) + 1, lineEnd(yaml, item), ""]]
      : [],
  );
}

/**
 * Takes the group out of every list that names it, and the group's own line out of access.yaml's
 * groups. A person left in no group loses the groups key, as access.yaml writes them. Returns
 * whether a list other than a person's was left empty.
 */
function dropNames(doc: Document, kind: GroupFileKind, group: string): boolean {
  let emptied = false;
  visit(doc, {
    Pair: (_key, pair, path) => {
      const place = placeOf([...path, pair], false);
      if (place === `${kind}.${group}` || (kind === "access" && place === `groups.${group}`)) {
        return visit.REMOVE;
      }
      if (!isSeq(pair.value) || !PLACES[kind].some((each) => each.test(`${place}.*`))) {
        return undefined;
      }
      pair.value.items = pair.value.items.filter(
        (item) => !(isScalar(item) && item.value === group),
      );
      if (pair.value.items.length > 0) {
        return undefined;
      }
      if (kind === "access" || kind === "scopes") {
        return visit.REMOVE;
      }
      emptied = true;
      return undefined;
    },
  });
  return emptied;
}

/**
 * A model file without each access policy line for the group. Refused when a line names it among
 * other groups, which Dipper doesn't rewrite, or when a cube or view would be left with no line,
 * since a cube with no access policy is open to everyone.
 */
function removeFromModel(text: string, group: string, file: string): Removed {
  const doc = parseDocument(text);
  const cubes = ["cubes", "views"].flatMap((key) => {
    const list = doc.get(key, true);
    return isSeq(list) ? list.items.filter((item) => isMap(item)) : [];
  });
  const drops: [number, number][] = [];
  for (const cube of cubes) {
    const lines = policyLines(text, cube, group, file);
    if ("refused" in lines) {
      return lines;
    }
    drops.push(...lines.drops);
  }
  let removed = text;
  for (const [start, end] of drops.toSorted((a, b) => b[0] - a[0])) {
    removed = `${removed.slice(0, start)}${removed.slice(end)}`;
  }
  return { text: removed };
}

/** Whether the policy line names the group in a list of groups. */
function namesAmong(entry: unknown, group: string): boolean {
  const groups = isMap(entry) ? entry.get("groups", true) : undefined;
  return isSeq(groups) && groups.items.some((item) => isScalar(item) && item.value === group);
}

/** The text ranges of one cube's access policy lines for the group, or why they can't go. */
function policyLines(
  text: string,
  cube: YAMLMap,
  group: string,
  file: string,
): { readonly drops: [number, number][] } | { readonly refused: string } {
  const policy = cube.get("access_policy", true);
  if (!isSeq(policy)) {
    return { drops: [] };
  }
  const name = String(cube.get("name"));
  const lines = policy.items.filter((entry) => isMap(entry) && entry.get("group") === group);
  if (policy.items.some((entry) => namesAmong(entry, group))) {
    return {
      refused: `The ${name} cube in ${file} names ${group} among other groups in one access policy line. Change that line by hand first.`,
    };
  }
  if (lines.length > 0 && lines.length === policy.items.length) {
    return {
      refused: `The ${name} cube in ${file} lets only ${group} see it. Give its access policy another group first.`,
    };
  }
  if (lines.length > 0 && policy.flow === true) {
    throw new CommandError(
      "invalid_file",
      `${file} writes the ${name} cube's access policy on one line, which Dipper doesn't rewrite.`,
    );
  }
  return {
    drops: lines.flatMap((entry): [number, number][] =>
      isMap(entry) && entry.range
        ? [[text.lastIndexOf("\n", entry.range[0] - 1) + 1, lineEnd(text, entry)]]
        : [],
    ),
  };
}
