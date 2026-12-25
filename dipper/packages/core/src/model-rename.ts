// Shared Cube model rename executor (concept/metrics.md#renaming-one, #renaming-a-cube):
// rewrites Cube views and client repo files, checks broken views and runs the renamed model in a
// private Cube draft, re-plans under the repo write lock before committing, and rewrites external
// stores (app drafts, alerts, routines, Inbox charts, personal skills, Home choices).
import { isMap, isScalar, isSeq, parseDocument, type Scalar, type YAMLMap } from "yaml";
import Type, { type Static } from "typebox";
import type { Context } from "./command.ts";
import type { CubeQuery } from "./cube/schema.ts";
import { modelFiles, VIEWS_DIR } from "./model/model.ts";
import { writeChecked } from "./model/publish.ts";
import type { SqlContext } from "./model/refs.ts";
import {
  changeFile,
  filesNaming,
  namedFiles,
  renameInStores,
  type Rewritten,
} from "./model-uses.ts";
import { applySplices, swap, type Splice } from "./model/write.ts";

/** How a source rename updates Cube views that expose the renamed cube or member. */
interface ViewSourceRename {
  readonly cube: string;
  readonly member?: string;
  readonly to: string;
  /** Extra rewriting on a view file's text, such as SQL that names a renamed cube in braces. */
  readonly rest?: (text: string) => string;
}

/** What a member or cube rename planner supplies to the shared rename executor. */
export interface RenamePlan {
  readonly noun: string;
  readonly was: string;
  readonly name: string;
  readonly title: string;
  /** Rewritten Cube model files, with the renamed cube's own file first. */
  readonly modelFiles: readonly [Rewritten, ...Rewritten[]];
  /** Matches non-model client repo files that need rewriting. */
  readonly matches: (text: string) => boolean;
  /** How Cube views referencing the renamed cube or member are updated. */
  readonly view: ViewSourceRename;
  readonly check: CubeQuery | undefined;
  /** Rewrites text references to the renamed cube or member. */
  readonly swap: (text: string) => string;
  /** Rewrites DuckDB SQL flat column references (alert.sql or derived dataset sql). */
  readonly swapSql: (sql: string, context?: SqlContext) => string;
  /** Each metric's full name before and after, for people's Home. */
  readonly metrics: readonly (readonly [from: string, to: string])[];
}

/** What a rename changed. */
export const Renamed = Type.Object({
  name: Type.String({
    description: "Its name in queries after, such as orders.cost, or purchases for a cube.",
  }),
  was: Type.String({ description: "Its name in queries before." }),
  title: Type.String(),
  files: Type.Array(Type.String(), {
    description:
      "Each file in the client repo the rename rewrote, the cube's own first, but for those of apps, hubs, and skills you can't open.",
  }),
  also: Type.Array(Type.String(), {
    description:
      "What it renamed outside the repo: drafts of apps, hubs, and functions, alerts, routines, charts and answers in Inbox, personal skills, and people's Home. What you can't open is counted, not named.",
  }),
});
export type Renamed = Static<typeof Renamed>;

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

function renameInPath(
  text: string,
  path: YAMLMap,
  { cube, member, to }: ViewSourceRename,
): Splice[] {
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
 * The view files that must change in the source rename's commit, keeping each view's public names.
 */
async function renameViewSources(repoDir: string, rename: ViewSourceRename): Promise<Rewritten[]> {
  const rest = rename.rest ?? ((text: string) => text);
  return (await modelFiles(repoDir, VIEWS_DIR)).flatMap(({ file, text: before }) => {
    const splices = pathsOf(before).flatMap((path) => renameInPath(before, path, rename));
    const text = rest(applySplices(before, splices));
    return text === before ? [] : [{ file, before, text }];
  });
}

async function resolveFiles(
  repoDir: string,
  planned: RenamePlan,
): Promise<readonly [Rewritten, ...Rewritten[]]> {
  const [own, ...otherModel] = planned.modelFiles;
  const views = await renameViewSources(repoDir, planned.view);
  const others = (await filesNaming(repoDir, planned.matches))
    .map(({ file, text }) => ({
      file,
      before: text,
      text: changeFile(file, text, planned.swap),
    }))
    .filter(({ before, text }) => text !== before);
  return [own, ...otherModel, ...views, ...others];
}

/** Checks the rewrite in a private Cube draft, then commits only if the files still match. */
export async function applyRename(
  context: Context,
  plan: () => Promise<RenamePlan>,
): Promise<Renamed> {
  const committed = await writeChecked(context, {
    done: "renamed",
    plan: async () => {
      const rename = await plan();
      const files = await resolveFiles(context.repoDir, rename);
      const [own, ...also] = files;
      return { ...own, also, rename, files, checkedInputs: JSON.stringify(files) };
    },
    check: ({ rename: { check, name } }) =>
      check === undefined ? undefined : { what: name, query: check },
    conflict: ({ rename: { name } }) =>
      `The client repo changed while Cube was checking ${name}, so nothing was renamed. Try again.`,
    commit: ({ rename, files }) => ({
      message: `Rename ${rename.noun} ${rename.was} to ${rename.name}`,
      result: { ...rename, files },
    }),
  });
  const { name, was, title } = committed;
  const { files, hidden } = await namedFiles(
    context,
    committed.files.map(({ file }) => file),
  );
  return {
    name,
    was,
    title,
    files,
    also: await renameInStores(context, committed, hidden),
  };
}
