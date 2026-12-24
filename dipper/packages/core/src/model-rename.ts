// Shared Cube model rename executor (concept/metrics.md#renaming-one, #renaming-a-cube):
// rewrites Cube views and client repo files, checks broken views and runs the renamed model in a
// private Cube draft, re-plans under the repo write lock before committing, and rewrites external
// stores (app drafts, alerts, Home choices).
import { isMap, isScalar, isSeq, parseDocument, type Scalar, type YAMLMap } from "yaml";
import Type, { type Static } from "typebox";
import type { Context } from "./command.ts";
import type { CubeQuery } from "./cube/schema.ts";
import { CommandError } from "./errors.ts";
import { modelFiles, readModel } from "./model/model.ts";
import { writeChecked } from "./model/publish.ts";
import type { SqlContext } from "./model/refs.ts";
import { filesNaming, renameInStores, usesOf, type Rewritten } from "./model-uses.ts";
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
    description: "Each file in the client repo the rename rewrote, the cube's own first.",
  }),
  also: Type.Array(Type.String(), {
    description:
      "What it renamed outside the repo: drafts of apps and hubs, alerts, and people's Home.",
  }),
});
export type Renamed = Static<typeof Renamed>;

/** A view of a model file, with each of its paths to a cube. */
interface ViewPaths {
  readonly name: string;
  readonly paths: readonly YAMLMap[];
}

function viewsIn(text: string): ViewPaths[] {
  if (!text.includes("views")) {
    return [];
  }
  const views = parseDocument(text).get("views", true);
  return (isSeq(views) ? views.items : [])
    .filter((view) => isMap(view))
    .map((view) => {
      const paths = view.get("cubes", true);
      return {
        name: String(view.get("name")),
        paths: isSeq(paths) ? paths.items.filter((path) => isMap(path)) : [],
      };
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
 * The files whose views must change in the source rename's commit, keeping each view's public
 * names. A view may sit beside cubes, in a file the rename already rewrote: `planned` has its text.
 */
async function renameViewSources(
  repoDir: string,
  rename: ViewSourceRename,
  planned: ReadonlyMap<string, string>,
): Promise<Rewritten[]> {
  const rest = rename.rest ?? ((text: string) => text);
  return (await modelFiles(repoDir, "model")).flatMap(({ file, text: before }) => {
    const start = planned.get(file) ?? before;
    const views = viewsIn(start);
    if (views.length === 0) {
      return [];
    }
    const splices = views
      .flatMap(({ paths }) => paths)
      .flatMap((path) => renameInPath(start, path, rename));
    const text = rest(applySplices(start, splices));
    return text === start ? [] : [{ file, before, text }];
  });
}

/** The name a path gives the member, when it shows every field of the cube and not this one apart. */
function wildcardName(path: YAMLMap, cube: string, member: string): string | undefined {
  const joinPath = path.get("join_path");
  const excludes: unknown = path.get("excludes", true);
  const shows =
    path.get("includes") === "*" &&
    typeof joinPath === "string" &&
    joinPath.split(".").at(-1) === cube &&
    !(isSeq(excludes) && excludes.items.some((item) => isScalar(item) && item.value === member));
  if (!shows) {
    return undefined;
  }
  const alias = path.get("alias");
  const prefix = typeof alias === "string" ? alias : cube;
  return path.get("prefix") === true ? `${prefix}_${member}` : member;
}

/**
 * Throws while something uses the member through a view that shows every field of its cube. Such a
 * view lists no member an alias could keep the old name of, so the rename would break that use.
 */
async function refuseWildcardUses(
  context: Context,
  { cube, member }: ViewSourceRename,
): Promise<void> {
  if (member === undefined) {
    return;
  }
  const fields = (await modelFiles(context.repoDir, "model"))
    .flatMap(({ text }) => viewsIn(text))
    .flatMap(({ name, paths }) =>
      paths.flatMap((path) => {
        const field = wildcardName(path, cube, member);
        return field === undefined ? [] : [{ view: name, field: `${name}.${field}` }];
      }),
    );
  for (const { view, field } of fields) {
    const uses = await usesOf(context, await readModel(context.repoDir), field);
    if (uses.length > 0) {
      throw new CommandError(
        "conflict",
        `Renaming ${cube}.${member} would also rename ${field}, which is used by ${uses.join(", ")}. The view ${view} shows every field of ${cube}, so it can't keep the old name. Take ${field} out of those first, or list the view's fields by name with cube.view.edit.`,
      );
    }
  }
}

async function resolveFiles(
  repoDir: string,
  planned: RenamePlan,
): Promise<readonly [Rewritten, ...Rewritten[]]> {
  const [own, ...otherModel] = planned.modelFiles;
  const texts = new Map(planned.modelFiles.map(({ file, text }) => [file, text]));
  const views = await renameViewSources(repoDir, planned.view, texts);
  const withViews = (each: Rewritten): Rewritten =>
    views.find(({ file }) => file === each.file) ?? each;
  const others = (await filesNaming(repoDir, planned.matches)).map(({ file, text }) => ({
    file,
    before: text,
    text: planned.swap(text),
  }));
  return [
    withViews(own),
    ...otherModel.map(withViews),
    ...views.filter(({ file }) => !texts.has(file)),
    ...others,
  ];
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
      await refuseWildcardUses(context, rename.view);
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
  const { name, was, title, files } = committed;
  return {
    name,
    was,
    title,
    files: files.map(({ file }) => file),
    also: await renameInStores(context, committed),
  };
}
