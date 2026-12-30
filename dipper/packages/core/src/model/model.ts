// The client's Cube model as its YAML files say it, model/cubes/*.yml in the client repo, for
// adding a metric (concept/metrics.md#adding-a-metric). Cube answers what a person can query;
// only the files say how a member is calculated and which groups each cube's policy names.
import Type, { type Static } from "typebox";
import type { CubeQuery } from "../cube/schema.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { liveFiles, namesUnder, perFile, perFiles, type LiveFile } from "../repo/live-files.ts";
import { checkRead, hasConflictMarkers, readYaml, type Checked } from "../parse.ts";

/** Where a client repo keeps its cubes. */
const MODEL_DIR = "model/cubes";

/** Where a client repo keeps its Cube views, and the file Dipper writes a managed view to. */
export const VIEWS_DIR = "model/views";
export const viewFile = (name: string): string => `${VIEWS_DIR}/${name}.yml`;

const Member = Type.Object({
  name: Type.String(),
  title: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  sql: Type.Optional(Type.String()),
  /** A measure's aggregation, such as sum, or a dimension's type, such as time. */
  type: Type.Optional(Type.String()),
  filters: Type.Optional(Type.Array(Type.Object({ sql: Type.String() }))),
  /** A measure's window, such as { trailing: 7 day }. Written by hand, so its reader parses it. */
  rolling_window: Type.Optional(Type.Unknown()),
  /** Set on the dimension that is the cube's key. */
  primary_key: Type.Optional(Type.Boolean()),
  /** False on a member no query may name, such as a key Dipper added. */
  public: Type.Optional(Type.Boolean()),
  /** Custom granularities declared on a time dimension, such as week_sunday or minute_15. */
  granularities: Type.Optional(Type.Array(Type.Object({ name: Type.String() }))),
  meta: Type.Optional(Type.Unknown()),
});
export type ModelMember = Static<typeof Member>;

const Names = Type.Union([Type.Literal("*"), Type.Array(Type.String())]);

/** One line of a cube's access policy. Cube also allows parts Dipper doesn't read. */
const PolicyEntry = Type.Object({
  group: Type.Optional(Type.String()),
  member_level: Type.Optional(
    Type.Object({
      includes: Type.Optional(Names),
      excludes: Type.Optional(Type.Array(Type.String())),
    }),
  ),
});
export type PolicyEntry = Static<typeof PolicyEntry>;

const Cube = Type.Object({
  name: Type.String(),
  title: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  /** The table the cube reads, such as lake.marts.fct_orders, or the SQL it reads in its place. */
  sql_table: Type.Optional(Type.String()),
  sql: Type.Optional(Type.String()),
  /** The cube it takes members and its access policy from. Dipper doesn't follow it. */
  extends: Type.Optional(Type.String()),
  public: Type.Optional(Type.Boolean()),
  joins: Type.Optional(
    Type.Array(
      Type.Object({
        name: Type.String(),
        /** Such as many_to_one, or one of Cube's older names for it, such as belongs_to. */
        relationship: Type.Optional(Type.String()),
        /** The join's condition, such as {CUBE}.customer_id = {customers}.customer_id. */
        sql: Type.Optional(Type.String()),
      }),
    ),
  ),
  /** The cube's own meta, such as the time dimension its metrics are counted by. */
  meta: Type.Optional(Type.Unknown()),
  measures: Type.Optional(Type.Array(Member)),
  dimensions: Type.Optional(Type.Array(Member)),
  segments: Type.Optional(Type.Array(Member)),
  access_policy: Type.Optional(Type.Array(PolicyEntry)),
  /** Read only to refuse them, by both names Cube takes (cubes/pre-aggregations.ts). */
  pre_aggregations: Type.Optional(Type.Unknown()),
  preAggregations: Type.Optional(Type.Unknown()),
});
export type ModelCube = Static<typeof Cube>;

const CubeFile = Type.Object({ cubes: Type.Optional(Type.Array(Cube)) });

/** A cube, with the file that defines it and that file's text. */
export interface Located {
  /** The file's path in the client repo, such as model/cubes/orders.yml. */
  readonly file: string;
  readonly text: string;
  readonly cube: ModelCube;
}

export type ModelEdits = ReadonlyMap<string, string | undefined>;

/**
 * A model folder's YAML files, with the proposed edits in place of their live files. An edited file
 * is a new object each time, so nothing worked out from it is ever kept for the live one.
 */
export async function modelFiles(
  repoDir: string,
  dir: string,
  edits?: ModelEdits,
): Promise<LiveFile[]> {
  // Model paths and draft keys use /, including when listing the whole model from its root.
  const names = await namesUnder(repoDir, dir, "/");
  const paths = new Set([...names.map((name) => `${dir}/${name}`), ...(edits?.keys() ?? [])]);
  const files = [...paths].filter((file) => file.startsWith(`${dir}/`) && /\.ya?ml$/.test(file));
  const live = await liveFiles(
    repoDir,
    files.filter((file) => edits?.has(file) !== true),
  );
  const edited = [...(edits ?? [])].flatMap(([file, text]) =>
    text === undefined || !files.includes(file) ? [] : [{ file, text }],
  );
  return [...live, ...edited].sort((a, b) => (a.file < b.file ? -1 : 1));
}

/** A version of the model's files, which changes when any of them does. */
export const modelVersion = perFiles((files) => hashOf(JSON.stringify(files)));

/** One parse of a model file, which each reader checks for the parts it reads. */
export const modelYaml = perFile(({ text }) => readYaml(text));

/** A cube file Dipper can't read, and why. */
export interface UnreadableFile {
  readonly file: string;
  readonly text: string;
  readonly problems: readonly string[];
  /** False when Cube may still run the file: it holds Jinja, or YAML of a shape Dipper doesn't know. */
  readonly broken: boolean;
}

const JINJA = /\{[%{#]/u;

/** Read apart from publishedCubes, which throws at the first bad file. */
const readableCubes = perFile(({ file, text }): ModelCube[] | UnreadableFile => {
  const read = readYaml(text);
  const checked = checkRead(CubeFile, read, {});
  if ("value" in checked) {
    return checked.value.cubes ?? [];
  }
  const broken = "problems" in read && (hasConflictMarkers(text) || !JINJA.test(text));
  return { file, text, problems: checked.problems, broken };
});

/** The cubes in every file Dipper can read, and the files it can't, so one can't hide the rest. */
export async function readableModel(
  repoDir: string,
): Promise<{ readonly model: Located[]; readonly unreadable: UnreadableFile[] }> {
  const model: Located[] = [];
  const unreadable: UnreadableFile[] = [];
  for (const entry of await modelFiles(repoDir, MODEL_DIR)) {
    const cubes = readableCubes(entry);
    if ("problems" in cubes) {
      unreadable.push(cubes);
    } else {
      model.push(...cubes.map((cube) => ({ file: entry.file, text: entry.text, cube })));
    }
  }
  return { model, unreadable };
}

const publishedCubes = perFile((entry) => cubesOf(entry.file, modelYaml(entry)));

/**
 * Every cube in the client repo's YAML model files. Throws when a file can't be read as cubes.
 * Requests share the cubes, which are frozen: copy one to change it.
 */
export async function readModel(repoDir: string, edits?: ModelEdits): Promise<Located[]> {
  return cubesInFiles(await modelFiles(repoDir, MODEL_DIR, edits));
}

/** The cubes in those of the model's files that define cubes, as readModel gives them. */
export function cubesInFiles(files: readonly LiveFile[]): Located[] {
  return files
    .filter(({ file }) => file.startsWith(`${MODEL_DIR}/`))
    .flatMap((entry) =>
      publishedCubes(entry).map((cube) => ({ file: entry.file, text: entry.text, cube })),
    );
}

/** The cubes one model file's text defines. Throws when it can't be read as cubes. */
export function cubesIn(file: string, text: string): Located[] {
  return cubesOf(file, readYaml(text)).map((cube) => ({ file, text, cube }));
}

/** The cubes in a parsed model file, including keys Dipper doesn't interpret. */
export function cubesOf(file: string, read: Checked<unknown>): ModelCube[] {
  const checked = checkRead(CubeFile, read, {});
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_file",
      `${file} has problems, so Dipper can't change the Cube model: ${checked.problems.join("; ")}`,
    );
  }
  return checked.value.cubes ?? [];
}

/** Look up source cubes and their parents within one read of the model. */
export function cubesByName(model: readonly Located[]): ReadonlyMap<string, ModelCube> {
  return new Map(model.map(({ cube }) => [cube.name, cube]));
}

/** The cube with this name. Throws not_found when no YAML file defines it. */
export function findCube(model: readonly Located[], name: string): Located {
  const found = model.find(({ cube }) => cube.name === name);
  if (found === undefined) {
    const names = model.map(({ cube }) => cube.name).join(", ");
    throw new CommandError(
      "not_found",
      `No file in ${MODEL_DIR} defines a cube named ${name}. The cubes are: ${names}.`,
    );
  }
  return found;
}

/** Every measure, dimension, and segment of a cube. */
export function membersOf(cube: ModelCube): ModelMember[] {
  return [...(cube.measures ?? []), ...(cube.dimensions ?? []), ...(cube.segments ?? [])];
}

/**
 * Every member of a cube, including any inherited through `extends`. Returns `undefined` when an
 * `extends` chain is incomplete or circular. The caller decides how to handle an unknown set.
 */
export function allMembersOf(
  byName: ReadonlyMap<string, ModelCube>,
  cube: ModelCube,
): ModelMember[] | undefined {
  const seen = new Set<string>();
  const members = new Map<string, ModelMember>();
  let current: ModelCube | undefined = cube;
  while (current !== undefined && !seen.has(current.name)) {
    seen.add(current.name);
    for (const member of membersOf(current)) {
      if (!members.has(member.name)) {
        members.set(member.name, member);
      }
    }
    if (current.extends === undefined) {
      return [...members.values()];
    }
    current = byName.get(current.extends);
  }
  return undefined;
}

/** The SQL a member is calculated by: its own, then its filters'. */
export const sqlOf = ({ sql = "", filters = [] }: ModelMember): string[] => [
  sql,
  ...filters.map((filter) => filter.sql),
];

/** Fully qualified members of this kind that a model check can run. */
export function runnableMembersOf(cube: ModelCube, kind: "measures" | "dimensions"): string[] {
  return (cube[kind] ?? [])
    .filter((member) => member.public !== false && member.primary_key !== true)
    .map(({ name }) => `${cube.name}.${name}`);
}

/** A one-row check of the first runnable measure, or dimension on a lookup cube. */
export function runnableMemberOf(cube: ModelCube): CubeQuery | undefined {
  const [measure] = runnableMembersOf(cube, "measures");
  if (measure !== undefined) {
    return { measures: [measure], limit: 1 };
  }
  const [dimension] = runnableMembersOf(cube, "dimensions");
  return dimension === undefined ? undefined : { dimensions: [dimension], limit: 1 };
}
