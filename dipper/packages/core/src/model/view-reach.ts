// Directed join reachability across cubes and views (both managed and hand-written).
import Type, { type Static } from "typebox";
import type { JoinReach, ViewReach } from "../cube/view-reach.ts";
import { CommandError } from "../errors.ts";
import { checkRead } from "../parse.ts";
import { perFile, perFiles, type LiveFile } from "../repo/live-files.ts";
import {
  cubesInFiles,
  modelFiles,
  modelYaml,
  type Located,
  type ModelCube,
  type ModelEdits,
} from "./model.ts";
import { relationshipOf } from "./relationship.ts";

const LooseInclude = Type.Union([
  Type.String(),
  Type.Object({ name: Type.String(), alias: Type.Optional(Type.String()) }),
]);
const LooseCubePath = Type.Object({
  join_path: Type.String(),
  prefix: Type.Optional(Type.Boolean()),
  alias: Type.Optional(Type.String()),
  includes: Type.Optional(Type.Union([Type.Literal("*"), Type.Array(LooseInclude)])),
  excludes: Type.Optional(Type.Array(Type.String())),
});
const LooseMeasure = Type.Object({
  name: Type.String(),
  sql: Type.Optional(Type.String()),
});
const LooseView = Type.Object({
  name: Type.String(),
  cubes: Type.Optional(Type.Array(LooseCubePath)),
  measures: Type.Optional(Type.Array(LooseMeasure)),
});
const LooseViewFile = Type.Object({ views: Type.Optional(Type.Array(LooseView)) });

type LooseCubePath = Static<typeof LooseCubePath>;
type LooseView = Static<typeof LooseView>;

interface ViewDimension {
  readonly sourceCube: string;
  readonly path: readonly string[];
}

export interface ModelReach extends JoinReach {
  readonly cubes: ReadonlyMap<string, ModelCube>;
}

/** The views one model file defines. None for a file that can't be read as views. */
export const viewsIn = perFile((entry): LooseView[] => {
  const checked = checkRead(LooseViewFile, modelYaml(entry), {});
  return "problems" in checked ? [] : (checked.value.views ?? []);
});

export const EMPTY_REACH: ModelReach = buildModelReach([], []);

function addEdge(graph: Map<string, Set<string>>, from: string, to: string): void {
  const next = graph.get(from) ?? new Set<string>();
  next.add(to);
  graph.set(from, next);
}

function buildGraph(cubes: readonly ModelCube[]): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const cube of cubes) {
    for (const join of cube.joins ?? []) {
      const relation = relationshipOf(join.relationship);
      if (relation === "many_to_one" || relation === "one_to_one") {
        addEdge(graph, cube.name, join.name);
      }
      if (relation === "one_to_many" || relation === "one_to_one") {
        addEdge(graph, join.name, cube.name);
      }
    }
  }
  return graph;
}

/** Follow indirect joins at most once per source in this version of the model. */
function reachAmong(cubes: readonly ModelCube[]): JoinReach["canReach"] {
  const graph = buildGraph(cubes);
  const paths = new Map<string, Set<string>>();
  return (fact, target) => {
    if (fact === target) {
      return true;
    }
    const direct = graph.get(fact);
    if (direct === undefined) {
      return false;
    }
    if (direct.has(target)) {
      return true;
    }
    let destinations = paths.get(fact);
    if (destinations === undefined) {
      // A Set visits what is added while it is read, including paths with cycles.
      destinations = new Set(direct);
      for (const each of destinations) {
        for (const next of graph.get(each) ?? []) {
          destinations.add(next);
        }
      }
      paths.set(fact, destinations);
    }
    return destinations.has(target);
  };
}

const MEASURE_TOKEN = /\{([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?\}/g;

/** References in a member's SQL, including same-cube calculations and raw joined columns. */
export function referencesIn(cube: string, sql: string): string[] {
  const refs: string[] = [];
  for (const [, first = "", second] of sql
    .replace(/\{(\w+)\}\.(\w+)/g, "{$1.$2}")
    .matchAll(MEASURE_TOKEN)) {
    const source = second === undefined || first === "CUBE" ? cube : first;
    refs.push(`${source}.${second ?? first}`);
  }
  return refs;
}

interface ParsedViewMembers {
  /** The cube each measure a path includes is counted in. */
  readonly measures: Map<string, ReadonlySet<string>>;
  readonly dimensions: Map<string, ViewDimension>;
}

interface PathContext {
  readonly rootCube: string;
  readonly sourceCube: string;
  readonly segments: readonly string[];
  readonly cube: ModelCube;
  readonly prefixText: string;
  readonly measureNames: ReadonlySet<string>;
  readonly dimensionNames: ReadonlySet<string>;
}

function addViewMember(
  ctx: PathContext,
  sourceName: string,
  publicName: string,
  out: ParsedViewMembers,
): void {
  if (ctx.measureNames.has(sourceName)) {
    out.measures.set(publicName, new Set([ctx.rootCube]));
  } else if (ctx.dimensionNames.has(sourceName)) {
    out.dimensions.set(publicName, { sourceCube: ctx.sourceCube, path: ctx.segments });
  }
}

function addWildcardMembers(
  ctx: PathContext,
  excluded: ReadonlySet<string>,
  out: ParsedViewMembers,
): void {
  for (const member of [...(ctx.cube.measures ?? []), ...(ctx.cube.dimensions ?? [])]) {
    if (member.public !== false && member.primary_key !== true && !excluded.has(member.name)) {
      addViewMember(ctx, member.name, `${ctx.prefixText}${member.name}`, out);
    }
  }
}

function contextOfPath(
  path: LooseCubePath,
  cubesByName: ReadonlyMap<string, ModelCube>,
): PathContext | undefined {
  const segments = path.join_path.split(".").filter((segment) => segment !== "");
  const [rootCube] = segments;
  const sourceCube = segments.at(-1);
  const cube = sourceCube === undefined ? undefined : cubesByName.get(sourceCube);
  if (rootCube === undefined || sourceCube === undefined || cube === undefined) {
    return undefined;
  }
  return {
    rootCube,
    sourceCube,
    segments,
    cube,
    prefixText: path.prefix === true ? `${path.alias ?? sourceCube}_` : "",
    measureNames: new Set((cube.measures ?? []).map(({ name }) => name)),
    dimensionNames: new Set((cube.dimensions ?? []).map(({ name }) => name)),
  };
}

function addIncludedPath(
  path: LooseCubePath,
  cubesByName: ReadonlyMap<string, ModelCube>,
  out: ParsedViewMembers,
): void {
  const ctx = contextOfPath(path, cubesByName);
  if (ctx === undefined) {
    return;
  }
  const excluded = new Set(path.excludes ?? []);
  const items = path.includes === "*" ? ["*"] : (path.includes ?? []);
  for (const item of items) {
    if (item === "*") {
      addWildcardMembers(ctx, excluded, out);
    } else if (typeof item === "string") {
      addViewMember(ctx, item, `${ctx.prefixText}${item}`, out);
    } else {
      addViewMember(ctx, item.name, item.alias ?? `${ctx.prefixText}${item.name}`, out);
    }
  }
}

interface DerivedState {
  readonly derivedSql: ReadonlyMap<string, string>;
  readonly resolved: Map<string, ReadonlySet<string>>;
  readonly visiting: Set<string>;
}

function tokenFacts(
  first: string,
  second: string | undefined,
  state: DerivedState,
): ReadonlySet<string> {
  if (second !== undefined && first !== "CUBE") {
    return new Set([first]);
  }
  return resolveDerivedFacts(second ?? first, state);
}

function resolveDerivedFacts(name: string, state: DerivedState): ReadonlySet<string> {
  const existing = state.resolved.get(name);
  if (existing !== undefined) {
    return existing;
  }
  const sql = state.derivedSql.get(name);
  if (sql === undefined || state.visiting.has(name)) {
    return new Set();
  }
  state.visiting.add(name);
  const facts = new Set<string>();
  for (const [, first = "", second] of sql.matchAll(MEASURE_TOKEN)) {
    for (const fact of tokenFacts(first, second, state)) {
      facts.add(fact);
    }
  }
  state.visiting.delete(name);
  state.resolved.set(name, facts);
  return facts;
}

function buildViewReach(
  view: LooseView,
  cubesByName: ReadonlyMap<string, ModelCube>,
  canReach: (fact: string, target: string) => boolean,
): ViewReach {
  const members: ParsedViewMembers = { measures: new Map(), dimensions: new Map() };
  const sourceCubes = new Set<string>();
  for (const path of view.cubes ?? []) {
    for (const segment of path.join_path.split(".")) {
      if (segment !== "") {
        sourceCubes.add(segment);
      }
    }
    addIncludedPath(path, cubesByName, members);
  }
  const derivedSql = new Map((view.measures ?? []).map(({ name, sql }) => [name, sql ?? ""]));
  // A measure the paths include keeps its own cube over a calculation by the same name.
  const resolved = members.measures;
  const state: DerivedState = { derivedSql, resolved, visiting: new Set() };
  for (const name of derivedSql.keys()) {
    resolveDerivedFacts(name, state);
  }
  const facts = new Set([...resolved.values()].flatMap((set) => [...set]));
  const canFactReachDimension = (fact: string, shortDim: string): boolean => {
    const path = members.dimensions.get(shortDim)?.path ?? [];
    return path.every((to, index) => canReach(path[index - 1] ?? fact, to));
  };
  const allReach = (required: ReadonlySet<string>, shortDim: string): boolean => {
    for (const fact of required) {
      if (!canFactReachDimension(fact, shortDim)) {
        return false;
      }
    }
    return true;
  };
  return {
    name: view.name,
    facts,
    sourceCubes,
    isMultiFact: facts.size > 1,
    measureFacts: (shortMeasure) => resolved.get(shortMeasure),
    dimensionSource: (shortDim) => members.dimensions.get(shortDim)?.sourceCube,
    canFactReachDimension,
    canSplit: (shortMeasure, shortDim) =>
      allReach(resolved.get(shortMeasure) ?? new Set(), shortDim),
    sharedDimensions: (required = facts) =>
      [...members.dimensions.keys()].filter((shortDim) => allReach(required, shortDim)),
  };
}

/** Computes directed join reachability and view field origins from parsed cubes and view YAML files. */
export function buildModelReach(
  cubes: readonly ModelCube[],
  viewFiles: readonly LiveFile[],
): ModelReach {
  const cubesByName = new Map(cubes.map((cube) => [cube.name, cube]));
  const canReach = reachAmong(cubes);
  const views = new Map<string, ViewReach>();
  for (const view of viewFiles.flatMap(viewsIn)) {
    views.set(view.name, buildViewReach(view, cubesByName, canReach));
  }
  return {
    cubes: cubesByName,
    views,
    canReach,
    sharedDimensionCubes: (facts: Iterable<string>) => {
      const required = [...facts];
      if (required.length === 0) {
        return [];
      }
      const factSet = new Set(required);
      return [...cubesByName.keys()].filter(
        (name) => !factSet.has(name) && required.every((fact) => canReach(fact, name)),
      );
    },
  };
}

/** Cube files and the joins and view fields derived from that same read. */
interface ModelWithReach {
  readonly model: readonly Located[];
  readonly reach: ModelReach;
}

function withReach(files: readonly LiveFile[]): ModelWithReach {
  // The cubes are already frozen, and now the catalog shares their locations too.
  const model = cubesInFiles(files).map((located) => Object.freeze(located));
  return {
    model: Object.freeze(model),
    reach: buildModelReach(
      model.map(({ cube }) => cube),
      files,
    ),
  };
}

const published = perFiles(withReach);

/** A bad cube file leaves the catalog without joins and calculations, but still with views. */
export async function readModelWithReach(
  repoDir: string,
  edits?: ModelEdits,
): Promise<ModelWithReach> {
  const files = await modelFiles(repoDir, "model", edits);
  try {
    // A draft's reach never takes the place of the live model's.
    return edits === undefined ? published(files) : withReach(files);
  } catch (error) {
    if (error instanceof CommandError && error.code === "invalid_file") {
      return { model: [], reach: buildModelReach([], files) };
    }
    throw error;
  }
}

/** Joins and views, both managed and hand-written, from the client repo's model folder. */
export async function readModelReach(repoDir: string, edits?: ModelEdits): Promise<ModelReach> {
  return (await readModelWithReach(repoDir, edits)).reach;
}
