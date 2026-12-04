// Keep a view's public names when someone renames a source cube or member, whether Dipper made
// the view or someone wrote it by hand.
import { isMap, isScalar, isSeq, parseDocument, type Scalar, type YAMLMap } from "yaml";
import { modelFiles, VIEWS_DIR } from "../model/model.ts";
import type { Rewritten } from "./rename-stores.ts";
import { applySplices, swap, type Splice } from "../model/write.ts";

interface SourceRename {
  readonly cube: string;
  readonly member?: string;
  readonly to: string;
}

function pathsOf(text: string): YAMLMap[] {
  const views = parseDocument(text).get("views", true);
  return (isSeq(views) ? views.items : []).flatMap((view) => {
    const paths = isMap(view) ? view.get("cubes", true) : undefined;
    return isSeq(paths) ? paths.items.filter((path) => isMap(path)) : [];
  });
}

// These identifier-shaped words are not strings when written bare in YAML.
const yamlName = (name: string): string =>
  /^(true|false|null)$/i.test(name) ? JSON.stringify(name) : name;

function includeSplices(path: YAMLMap, from: string, to: string): Splice[] {
  const includes: unknown = path.get("includes", true);
  return (isSeq(includes) ? includes.items : []).flatMap((item) =>
    isMap(item)
      ? swap(item.get("name", true), from, yamlName(to))
      : swap(item, from, `{ name: ${yamlName(to)}, alias: ${yamlName(from)} }`),
  );
}

/** Where the path leaves the member out, which it must still do under the member's new name. */
function excludeSplices(path: YAMLMap, from: string, to: string): Splice[] {
  const excludes: unknown = path.get("excludes", true);
  return (isSeq(excludes) ? excludes.items : []).flatMap((item) => swap(item, from, yamlName(to)));
}

/** Where the path's alias goes: just after `join_path`, in a map on one line or on several. */
function aliasSplice(text: string, path: YAMLMap, node: Scalar, alias: string): Splice[] {
  const key = path.items.find((pair) => pair.value === node)?.key;
  const keyAt = isScalar(key) ? key.range?.[0] : undefined;
  const end = node.range?.[1];
  if (keyAt === undefined || end === undefined) {
    return [];
  }
  if (path.flow === true) {
    return [{ at: end, drop: 0, text: `, alias: ${alias}` }];
  }
  const indent = " ".repeat(keyAt - (text.lastIndexOf("\n", keyAt - 1) + 1));
  const lineEnd = text.indexOf("\n", end);
  return [
    { at: lineEnd === -1 ? text.length : lineEnd, drop: 0, text: `\n${indent}alias: ${alias}` },
  ];
}

/**
 * The splice that keeps the fields of a path with `prefix: true` under the cube's old name: the
 * prefix is the path's last cube unless the path has an alias, so it gets the old name as one.
 */
function prefixSplices(text: string, path: YAMLMap, node: Scalar, was: string): Splice[] {
  return path.get("prefix") === true && !path.has("alias")
    ? aliasSplice(text, path, node, yamlName(was))
    : [];
}

function renameInPath(text: string, path: YAMLMap, { cube, member, to }: SourceRename): Splice[] {
  const node = path.get("join_path", true);
  if (!isScalar(node) || typeof node.value !== "string") {
    return [];
  }
  const names = node.value.split(".");
  if (member !== undefined) {
    return names.at(-1) === cube
      ? [...includeSplices(path, member, to), ...excludeSplices(path, member, to)]
      : [];
  }
  if (!names.includes(cube)) {
    return [];
  }
  const renamed = names.map((name) => (name === cube ? to : name)).join(".");
  return [
    ...swap(node, node.value, yamlName(renamed)),
    ...(names.at(-1) === cube ? prefixSplices(text, path, node, cube) : []),
  ];
}

/**
 * The view files that must change in the source rename's commit. `rest` is what else the rename
 * does to a view file's text, such as the SQL that names a renamed cube in braces.
 */
export async function renameViewSources(
  repoDir: string,
  rename: SourceRename,
  rest: (text: string) => string = (text) => text,
): Promise<Rewritten[]> {
  return (await modelFiles(repoDir, VIEWS_DIR)).flatMap(({ file, text: before }) => {
    const splices = pathsOf(before).flatMap((path) => renameInPath(before, path, rename));
    const text = rest(applySplices(before, splices));
    return text === before ? [] : [{ file, before, text }];
  });
}
