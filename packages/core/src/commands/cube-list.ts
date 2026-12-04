// cube.list: the cubes a person's groups can query, with each one's columns, which the Data page
// browses (concept/interface.md#data-page). It is for developers and admins, and leaves out the
// personal data a person's groups can't see. It reads definitions only. The page reads rows with
// query.run, so Cube's access policies and the personal data rules decide what it shows.
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { defineCommand } from "../command.ts";
import { loadMeta, type Meta } from "../cube/client.ts";
import { personalMembers } from "../cube/personal.ts";
import { titleOf, wordingOf, type MetaMember } from "../cube/wording.ts";
import { calculationsOf } from "../cubes/calculation.ts";
import { joinsOf } from "../cubes/joins.ts";
import { lookupsIn } from "../cubes/lookups.ts";
import {
  CubeList,
  DEFAULT_CUBE_ICON,
  type CubeColumn,
  type CubeSegment,
  type ListedCube,
} from "../cubes/listed.ts";
import { readModel, type Located } from "../model/model.ts";
import { readModelReach, type ModelReach, type ViewReach } from "../model/view-reach.ts";
import { NOTHING } from "../strict.ts";

export const cubeList = defineCommand({
  name: "cube.list",
  description:
    "Lists every cube the person's groups can query, for developers and admins, in the Cube model's order, as the Data page shows them: each one's title, icon, what its rows are, the time dimension its metrics are counted by, and its dimensions and metrics with what each means. It also counts the cubes and columns only other groups can query, without naming them. A column of personal data the person's groups can't see is one of those. It returns definitions only and runs no query. Read a cube's rows with query.run and ungrouped.",
  guidance:
    "Use for the cubes with their fields, joins, and what the person's groups can't see, such as before you draft a Cube view or a cube that joins another. To find a metric, use discover.",
  input: NOTHING,
  output: CubeList,
  effects: "read",
  role: "developer",
  orAdmin: true,
  run: async (_input, context) => {
    const { cube, person, signal, repoDir } = context;
    // Every group access.yaml names sees the whole model but the tables only Dipper reads.
    const everyGroup = listGroups(await readAccessFile(repoDir));
    const [own, whole, model, reach] = await Promise.all([
      loadMeta(cube, person.groups, signal),
      loadMeta(cube, everyGroup, signal),
      // A model file Dipper can't read leaves the page without joins, not without its cubes.
      readModel(repoDir).catch((): Located[] => []),
      readModelReach(repoDir),
    ]);
    const list = cubesOf(own, whole, personalMembers(own, person.groups));
    return { result: withModel(list, model, reach) };
  },
});

type MetaCube = Meta["cubes"][number];

function shortName(name: string): string {
  const dot = name.indexOf(".");
  return dot === -1 ? name : name.slice(dot + 1);
}

function viewColumns(columns: readonly CubeColumn[], view: ViewReach | undefined): CubeColumn[] {
  if (view?.isMultiFact !== true) {
    return [...columns];
  }
  const metrics = columns.filter((column) => column.kind === "metric");
  if (metrics.length === 0) {
    return [...columns];
  }
  return columns.map((column) => {
    if (column.kind !== "dimension") {
      return column;
    }
    const dimShort = shortName(column.name);
    const compatible = metrics
      .filter((metric) => view.canSplit(shortName(metric.name), dimShort))
      .map((metric) => metric.name);
    return compatible.length === metrics.length ? column : { ...column, splitsOnly: compatible };
  });
}

function withViewSplitLimits(cube: ListedCube, reach: ModelReach): ListedCube {
  const columns = viewColumns(cube.columns, reach.views.get(cube.name));
  const splitDate =
    cube.date !== undefined &&
    columns.some((column) => column.name === cube.date && column.splitsOnly !== undefined);
  if (!splitDate) {
    return { ...cube, columns };
  }
  const { date: _dropped, ...rest } = cube;
  return { ...rest, columns };
}

/**
 * Each cube with what only the model's files say: its joins to the other cubes in the list, how
 * each of its metrics is worked out, and any one-fact dimension limits on multi-fact views.
 */
function withModel(list: CubeList, model: readonly Located[], reach: ModelReach): CubeList {
  const cubes = model.map((located) => located.cube);
  const joins = joinsOf(cubes, new Set(list.cubes.map((cube) => cube.name)));
  const calculations = calculationsOf(cubes);
  const lookups = new Map(cubes.map((cube) => [cube.name, lookupsIn(cube)?.lookups]));
  const calculated = (column: CubeColumn): CubeColumn => {
    const calculation = column.kind === "metric" ? calculations.get(column.name) : undefined;
    return calculation === undefined ? column : { ...column, calculation };
  };
  return {
    ...list,
    cubes: list.cubes.map((cube) =>
      withViewSplitLimits(
        {
          ...cube,
          columns: cube.columns.map(calculated),
          joins: joins.get(cube.name) ?? [],
          ...withLookups(lookups.get(cube.name)),
        },
        reach,
      ),
    ),
  };
}

/** The marts a cube looks up, where it has any. */
const withLookups = (lookups: ListedCube["lookups"]): Pick<ListedCube, "lookups"> =>
  lookups === undefined ? {} : { lookups };

const columnCount = (cube: MetaCube | undefined): number =>
  cube === undefined ? 0 : cube.dimensions.length + cube.measures.length;

/**
 * The cubes in `own`, the person's view of the model, each with how many more columns `whole`,
 * every group's view, has. A cube with no column the person can query is only counted.
 */
function cubesOf(own: Meta, whole: Meta, personal: ReadonlySet<string>): CubeList {
  const seen = own.cubes.filter((cube) => columnCount(cube) > 0);
  const names = new Set(seen.map((cube) => cube.name));
  const all = new Map(whole.cubes.map((cube) => [cube.name, cube]));
  return {
    cubes: seen.map((cube): ListedCube => {
      const { name, title = name, description } = cube;
      const date = dateOf(cube);
      // Personal data the groups can't see is left out, and counted with the other groups' columns.
      const shown = (member: MetaMember): boolean => !personal.has(member.name);
      const dimensions = cube.dimensions.filter(shown);
      const measures = cube.measures.filter(shown);
      return {
        name,
        title,
        ...(description === undefined ? {} : { description }),
        icon: wordingOf(cube.meta).icon ?? DEFAULT_CUBE_ICON,
        ...(date === undefined ? {} : { date }),
        columns: [
          ...dimensions.map((member) => toColumn(member, "dimension")),
          ...measures.map((member) => toColumn(member, "metric")),
        ],
        segments: (cube.segments ?? []).map(toSegment),
        joins: [],
        restrictedColumns: Math.max(
          columnCount(all.get(name)) - dimensions.length - measures.length,
          0,
        ),
      };
    }),
    restrictedCubes: whole.cubes.filter((cube) => columnCount(cube) > 0 && !names.has(cube.name))
      .length,
  };
}

/** The time dimension the cube's meta names as its date, when the groups can see it. */
function dateOf(cube: MetaCube): string | undefined {
  const name = `${cube.name}.${cube.meta?.date ?? ""}`;
  return cube.dimensions.some((dimension) => dimension.name === name && dimension.type === "time")
    ? name
    : undefined;
}

function toSegment(member: MetaMember): CubeSegment {
  const { name, description } = member;
  return { name, title: titleOf(member), ...(description === undefined ? {} : { description }) };
}

function toColumn(member: MetaMember, kind: CubeColumn["kind"]): CubeColumn {
  const { name, description, type = kind === "metric" ? "number" : "string" } = member;
  return {
    name,
    kind,
    title: titleOf(member),
    ...(description === undefined ? {} : { description }),
    type,
  };
}
