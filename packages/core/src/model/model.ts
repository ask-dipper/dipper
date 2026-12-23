// The client's Cube model as its YAML files say it, model/cubes/*.yml in the client repo, for
// adding a metric (concept/metrics.md#adding-a-metric). Cube answers what a person can query;
// only the files say how a member is calculated and which groups each cube's policy names.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static } from "typebox";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { ifMissing, repoText } from "../repo/files.ts";
import { parsedFiles } from "../repo/parsed-files.ts";
import { checkYaml } from "../parse.ts";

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

/** A model folder's YAML files, with the proposed edits in place of their live files. */
export async function modelFiles(
  repoDir: string,
  dir: string,
  edits?: ModelEdits,
): Promise<{ file: string; text: string }[]> {
  const names = await readdir(join(repoDir, dir), { recursive: true }).catch(
    ifMissing<string[]>([]),
  );
  const paths = new Set([...names.map((name) => `${dir}/${name}`), ...(edits?.keys() ?? [])]);
  const files = [...paths].filter((file) => file.startsWith(`${dir}/`) && /\.ya?ml$/.test(file));
  const sources = await Promise.all(
    files.sort().map(async (file) => ({
      file,
      text: edits?.has(file) === true ? edits.get(file) : await repoText(repoDir, file),
    })),
  );
  return sources.flatMap(({ file, text }) => (text === undefined ? [] : [{ file, text }]));
}

const publishedCubes = parsedFiles<ModelCube[]>();

/** Every cube in the client repo's YAML model files. Throws when a file can't be read as cubes. */
export async function readModel(repoDir: string, edits?: ModelEdits): Promise<Located[]> {
  return (await modelFiles(repoDir, MODEL_DIR, edits)).flatMap(({ file, text }) => {
    if (edits?.has(file) === true) {
      return cubesIn(file, text);
    }
    // Clone only the definitions. Copying a Located[] also copies the full text for every cube.
    const cubes = publishedCubes([repoDir, file], text, () => parseCubes(file, text));
    return cubes.map((cube) => ({ file, text, cube }));
  });
}

/** The cubes one model file's text defines. Throws when it can't be read as cubes. */
export function cubesIn(file: string, text: string): Located[] {
  return parseCubes(file, text).map((cube) => ({ file, text, cube }));
}

function parseCubes(file: string, text: string): ModelCube[] {
  const checked = checkYaml(CubeFile, text, {});
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_file",
      `${file} has problems, so Dipper can't change the Cube model: ${checked.problems.join("; ")}`,
    );
  }
  return checked.value.cubes ?? [];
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
