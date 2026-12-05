// Directed join reachability across cubes and views (both managed and hand-written).
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";
import { checkYaml } from "../parse.ts";
import { modelFiles, readModel, type ModelCube } from "./model.ts";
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

export interface ViewReach {
  readonly name: string;
  readonly facts: ReadonlySet<string>;
  readonly sourceCubes: ReadonlySet<string>;
  readonly isMultiFact: boolean;
  measureFacts(shortMeasure: string): ReadonlySet<string> | undefined;
  dimensionSource(shortDim: string): string | undefined;
  canFactReachDimension(fact: string, shortDim: string): boolean;
  canSplit(shortMeasure: string, shortDim: string): boolean;
  sharedDimensions(facts?: ReadonlySet<string>): string[];
}

export interface ModelReach {
  readonly cubes: ReadonlyMap<string, ModelCube>;
  readonly views: ReadonlyMap<string, ViewReach>;
  canReach(fact: string, target: string): boolean;
  sharedDimensionCubes(facts: Iterable<string>): string[];
}

/** A member's name without its cube or view, such as count for orders.count. */
export function shortName(member: string): string {
  const dot = member.indexOf(".");
  return dot === -1 ? member : member.slice(dot + 1);
}

/**
 * The measures, by full name, that the dimension can split on a view of several facts. Undefined
 * when it splits them all, as on any other view, so only a real limit is said.
 */
export function splitsOnly(
  view: ViewReach | undefined,
  measures: readonly string[],
  dimension: string,
): string[] | undefined {
  if (view?.isMultiFact !== true || measures.length === 0) {
    return undefined;
  }
  const short = shortName(dimension);
  const compatible = measures.filter((measure) => view.canSplit(shortName(measure), short));
  return compatible.length === measures.length ? undefined : compatible;
}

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

function hasPath(
  graph: ReadonlyMap<string, ReadonlySet<string>>,
  from: string,
  to: string,
): boolean {
  if (from === to) {
    return true;
  }
  const visited = new Set<string>([from]);
  const queue: string[] = [from];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      continue;
    }
    for (const next of graph.get(current) ?? []) {
      if (next === to) {
        return true;
      }
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

const MEASURE_TOKEN = /\{([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?\}/g;

interface ParsedViewMembers {
  readonly directMeasures: Map<string, Set<string>>;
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
    out.directMeasures.set(publicName, new Set([ctx.rootCube]));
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
  if (path.includes === "*") {
    addWildcardMembers(ctx, excluded, out);
    return;
  }
  for (const item of path.includes ?? []) {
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
  readonly directMeasures: ReadonlyMap<string, ReadonlySet<string>>;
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
  const existing = state.resolved.get(name) ?? state.directMeasures.get(name);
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

function pathReachable(
  fact: string,
  path: readonly string[],
  canReach: (from: string, to: string) => boolean,
): boolean {
  const [first] = path;
  if (first === undefined || !canReach(fact, first)) {
    return false;
  }
  return path.slice(0, -1).every((from, index) => {
    const to = path[index + 1];
    return to !== undefined && canReach(from, to);
  });
}

function buildViewReach(
  view: LooseView,
  cubesByName: ReadonlyMap<string, ModelCube>,
  canReach: (fact: string, target: string) => boolean,
): ViewReach {
  const members: ParsedViewMembers = { directMeasures: new Map(), dimensions: new Map() };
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
  const resolved = new Map<string, ReadonlySet<string>>(members.directMeasures);
  const state: DerivedState = {
    directMeasures: members.directMeasures,
    derivedSql,
    resolved,
    visiting: new Set(),
  };
  for (const name of derivedSql.keys()) {
    resolveDerivedFacts(name, state);
  }
  const facts = new Set([...resolved.values()].flatMap((set) => [...set]));
  const canFactReachDimension = (fact: string, shortDim: string): boolean => {
    const dim = members.dimensions.get(shortDim);
    return dim === undefined || pathReachable(fact, dim.path, canReach);
  };
  return {
    name: view.name,
    facts,
    sourceCubes,
    isMultiFact: facts.size > 1,
    measureFacts: (shortMeasure: string) => resolved.get(shortMeasure),
    dimensionSource: (shortDim: string) => members.dimensions.get(shortDim)?.sourceCube,
    canFactReachDimension,
    canSplit: (shortMeasure: string, shortDim: string) => {
      const required = resolved.get(shortMeasure);
      if (required === undefined || !members.dimensions.has(shortDim)) {
        return true;
      }
      return [...required].every((fact) => canFactReachDimension(fact, shortDim));
    },
    sharedDimensions: (required: ReadonlySet<string> = facts) =>
      [...members.dimensions.keys()].filter((shortDim) =>
        [...required].every((fact) => canFactReachDimension(fact, shortDim)),
      ),
  };
}

/** Computes directed join reachability and view field origins from parsed cubes and view YAML files. */
export function buildModelReach(
  cubes: readonly ModelCube[],
  viewFiles: readonly { readonly text: string }[],
): ModelReach {
  const cubesByName = new Map(cubes.map((cube) => [cube.name, cube]));
  const graph = buildGraph(cubes);
  const canReach = (fact: string, target: string): boolean => hasPath(graph, fact, target);
  const views = new Map<string, ViewReach>();
  for (const { text } of viewFiles) {
    const checked = checkYaml(LooseViewFile, text, {});
    if ("problems" in checked) {
      continue;
    }
    for (const view of checked.value.views ?? []) {
      views.set(view.name, buildViewReach(view, cubesByName, canReach));
    }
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

/** Reads cubes and views (both managed and hand-written) from the client repo's model folder. */
export async function readModelReach(repoDir: string): Promise<ModelReach> {
  const located = await readModel(repoDir).catch((error: unknown) => {
    if (error instanceof CommandError && error.code === "invalid_file") {
      return [];
    }
    throw error;
  });
  const files = await modelFiles(repoDir, "model");
  return buildModelReach(
    located.map(({ cube }) => cube),
    files,
  );
}
