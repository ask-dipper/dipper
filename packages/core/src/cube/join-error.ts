// Translates Cube's raw join-path error into plain words naming the field, metric, and shared
// alternatives, and validates query/dataset dimension compatibility against model reachability.
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import type { JoinReach, ViewReach } from "./view-reach.ts";
import { memberOf } from "./personal.ts";
import type { CubeQuery } from "./schema.ts";

const JOIN_PATH_ERROR = /Can't find join path to join\s+(.+)/i;
const MAX_SUGGESTIONS = 6;

interface JoinErrorMeta {
  readonly cubes: readonly {
    readonly name: string;
    readonly meta?: { readonly date?: unknown } | undefined;
    readonly measures: readonly { readonly name: string }[];
    readonly dimensions: readonly { readonly name: string; readonly type?: string }[];
    readonly segments?: readonly { readonly name: string }[];
  }[];
}

export type QueryFilter =
  | { readonly member: string }
  | { readonly and: readonly QueryFilter[] }
  | { readonly or: readonly QueryFilter[] };

export interface QueryParts {
  readonly measures?: readonly string[] | undefined;
  readonly dimensions?: readonly string[] | undefined;
  readonly segments?: readonly string[] | undefined;
  readonly timeDimensions?:
    | readonly {
        readonly dimension: string;
        readonly granularity?: string | undefined;
        readonly dateRange?: unknown;
      }[]
    | undefined;
  readonly filters?: readonly QueryFilter[] | undefined;
  readonly order?: readonly (readonly [string, string])[] | undefined;
}

export interface VisibleSets {
  readonly measures: ReadonlySet<string>;
  readonly dimensions: ReadonlySet<string>;
  readonly cubes: ReadonlySet<string>;
  readonly timeDimensions?: ReadonlySet<string>;
  readonly cubeDates?: ReadonlyMap<string, readonly string[]>;
}

interface FieldRole {
  grouped: boolean;
  filtered: boolean;
}

/** True when Cube refused the query because the requested members have no join path between them. */
function isJoinPathError(error: unknown): boolean {
  return error instanceof CommandError && JOIN_PATH_ERROR.test(error.message);
}

function primaryDateOf(cube: JoinErrorMeta["cubes"][number], times: readonly string[]): string[] {
  const configured =
    typeof cube.meta?.date === "string" ? `${cube.name}.${cube.meta.date}` : undefined;
  if (configured !== undefined && times.includes(configured)) {
    return [configured];
  }
  if (cube.name === "calendar" && times.includes("calendar.day")) {
    return ["calendar.day"];
  }
  return [...times];
}

function visibleFromMeta(meta: JoinErrorMeta): VisibleSets {
  const timeDimensions = new Set<string>();
  const cubeDates = new Map<string, string[]>();
  for (const cube of meta.cubes) {
    const times = cube.dimensions.filter(({ type }) => type === "time").map(({ name }) => name);
    for (const time of times) {
      timeDimensions.add(time);
    }
    if (times.length === 0) {
      continue;
    }
    cubeDates.set(cube.name, primaryDateOf(cube, times));
  }
  return {
    measures: new Set(meta.cubes.flatMap((cube) => cube.measures.map(({ name }) => name))),
    dimensions: new Set(meta.cubes.flatMap((cube) => cube.dimensions.map(({ name }) => name))),
    cubes: new Set(meta.cubes.map(({ name }) => name)),
    timeDimensions,
    cubeDates,
  };
}

export function splitMember(member: string): readonly [string, string] {
  const dot = member.indexOf(".");
  return dot === -1 ? [member, ""] : [member.slice(0, dot), member.slice(dot + 1)];
}

export function collectFilterMembers(filter: QueryFilter): string[] {
  if ("or" in filter) {
    return filter.or.flatMap(collectFilterMembers);
  }
  return "and" in filter ? filter.and.flatMap(collectFilterMembers) : [filter.member];
}

function markRole(
  roles: Map<string, FieldRole>,
  member: string,
  kind: "grouped" | "filtered",
): void {
  const current = roles.get(member) ?? { grouped: false, filtered: false };
  current[kind] = true;
  roles.set(member, current);
}

function markTimeDimensions(
  roles: Map<string, FieldRole>,
  timeDimensions: NonNullable<QueryParts["timeDimensions"]>,
): void {
  for (const time of timeDimensions) {
    if (time.granularity !== undefined || time.dateRange === undefined) {
      markRole(roles, time.dimension, "grouped");
    }
    if (time.dateRange !== undefined) {
      markRole(roles, time.dimension, "filtered");
    }
  }
}

interface Classified {
  readonly measures: Set<string>;
  readonly roles: Map<string, FieldRole>;
  readonly visibleMeasures: ReadonlySet<string>;
}

function addClassified(
  names: readonly string[],
  kind: "grouped" | "filtered",
  state: Classified,
): void {
  for (const name of names) {
    if (state.visibleMeasures.has(name)) {
      state.measures.add(name);
    } else {
      markRole(state.roles, name, kind);
    }
  }
}

function classifyQuery(
  query: QueryParts,
  visibleMeasures: ReadonlySet<string>,
): { readonly measures: string[]; readonly roles: Map<string, FieldRole> } {
  const state: Classified = {
    measures: new Set(query.measures ?? []),
    roles: new Map<string, FieldRole>(),
    visibleMeasures,
  };
  for (const dim of query.dimensions ?? []) {
    markRole(state.roles, dim, "grouped");
  }
  markTimeDimensions(state.roles, query.timeDimensions ?? []);
  for (const segment of query.segments ?? []) {
    markRole(state.roles, segment, "filtered");
  }
  addClassified((query.filters ?? []).flatMap(collectFilterMembers), "filtered", state);
  addClassified(
    (query.order ?? []).map(([member]) => memberOf(member)),
    "grouped",
    state,
  );
  return { measures: [...state.measures], roles: state.roles };
}

export function requiredFactsFor(
  measure: string,
  reach: JoinReach,
): ReadonlySet<string> | undefined {
  const [owner, short] = splitMember(measure);
  const view = reach.views.get(owner);
  if (view !== undefined) {
    const facts = view.measureFacts(short);
    return facts !== undefined && facts.size > 0 ? facts : undefined;
  }
  return reach.cubes.has(owner) ? new Set([owner]) : undefined;
}

function checkFactReach(
  field: string,
  measureOwner: string,
  fact: string,
  reach: JoinReach,
): { readonly sourceCube?: string | undefined; readonly reachable: boolean } {
  const [fieldOwner, fieldShort] = splitMember(field);
  const view = reach.views.get(fieldOwner);
  if (view !== undefined) {
    const sourceCube = view.dimensionSource(fieldShort);
    if (sourceCube === undefined) {
      return { reachable: true };
    }
    const reachable =
      fieldOwner === measureOwner
        ? view.canFactReachDimension(fact, fieldShort)
        : reach.canReach(fact, sourceCube);
    return { sourceCube, reachable };
  }
  if (reach.cubes.has(fieldOwner)) {
    return { sourceCube: fieldOwner, reachable: reach.canReach(fact, fieldOwner) };
  }
  return { reachable: true };
}

function actionVerb(role: FieldRole): string {
  if (role.grouped && role.filtered) {
    return "group or filter";
  }
  return role.filtered ? "filter" : "group";
}

function sharedViewAlternatives(
  view: ViewReach,
  facts: ReadonlySet<string>,
  visible: VisibleSets,
): string[] {
  const target = facts.size > 1 ? facts : view.facts;
  return view
    .sharedDimensions(target)
    .map((dim) => `${view.name}.${dim}`)
    .filter((name) => visible.dimensions.has(name));
}

function formatSharedList(names: readonly string[]): string {
  if (names.length <= MAX_SUGGESTIONS) {
    return listed(names);
  }
  const rest = String(names.length - MAX_SUGGESTIONS);
  return `${names.slice(0, MAX_SUGGESTIONS).join(", ")}, and ${rest} more`;
}

function sharedCubeHint(
  field: string,
  pronoun: string,
  sharedCubes: readonly string[],
  visible: VisibleSets,
): string {
  if (visible.timeDimensions?.has(field) === true) {
    const sharedDates = sharedCubes.flatMap((cube) => visible.cubeDates?.get(cube) ?? []);
    if (sharedDates.length > 0) {
      return `Split or filter ${pronoun} by a shared date dimension instead: ${formatSharedList(sharedDates)}.`;
    }
  }
  return `Split or filter ${pronoun} by a shared dimension cube every fact joins (${listed(sharedCubes)}) instead.`;
}

function alternativesText(
  context: {
    readonly field: string;
    readonly view: ViewReach | undefined;
    readonly sameView: boolean;
    readonly facts: ReadonlySet<string>;
    readonly pronoun: string;
  },
  visible: VisibleSets,
  reach: JoinReach,
): string {
  const { field, view, sameView, facts, pronoun } = context;
  if (view !== undefined && sameView) {
    const shared = sharedViewAlternatives(view, facts, visible);
    if (shared.length > 0) {
      return `Split or filter ${pronoun} by shared dimensions instead: ${formatSharedList(shared)}.`;
    }
  }
  const target = view !== undefined && sameView && facts.size <= 1 ? view.facts : facts;
  const sharedCubes = reach.sharedDimensionCubes(target).filter((cube) => visible.cubes.has(cube));
  if (sharedCubes.length > 0) {
    return sharedCubeHint(field, pronoun, sharedCubes, visible);
  }
  return `Only fields from a shared dimension cube every fact joins (such as a calendar cube) can split ${pronoun}.`;
}

interface CompatibilityCheck {
  readonly field: string;
  readonly role: FieldRole;
  readonly measures: readonly string[];
  readonly visible: VisibleSets;
  readonly reach: JoinReach;
}

interface FieldCheckSummary {
  readonly incompatible: string[];
  readonly missingFacts: Set<string>;
  readonly allFacts: Set<string>;
  readonly sourceCube: string | undefined;
  readonly sameView: boolean;
}

function summarizeField({
  field,
  measures,
  reach,
}: Pick<CompatibilityCheck, "field" | "measures" | "reach">): FieldCheckSummary {
  const [fieldOwner] = splitMember(field);
  const incompatible: string[] = [];
  const missingFacts = new Set<string>();
  const allFacts = new Set<string>();
  let sourceCube: string | undefined;
  let sameView = false;

  for (const measure of measures) {
    const required = requiredFactsFor(measure, reach);
    if (required === undefined) {
      continue;
    }
    const [mOwner] = splitMember(measure);
    let metricFailed = false;
    for (const fact of required) {
      allFacts.add(fact);
      const checked = checkFactReach(field, mOwner, fact, reach);
      sourceCube ??= checked.sourceCube;
      if (!checked.reachable) {
        missingFacts.add(fact);
        metricFailed = true;
        sameView ||= fieldOwner === mOwner;
      }
    }
    if (metricFailed) {
      incompatible.push(measure);
    }
  }
  return { incompatible, missingFacts, allFacts, sourceCube, sameView };
}

/** Whether every fact the measures read can be split by the field. */
export function canSplitAll(field: string, measures: readonly string[], reach: JoinReach): boolean {
  return summarizeField({ field, measures, reach }).missingFacts.size === 0;
}

function problemForField(check: CompatibilityCheck): string | undefined {
  const { field, role, visible, reach } = check;
  const { incompatible, missingFacts, allFacts, sourceCube, sameView } = summarizeField(check);
  if (incompatible.length === 0 || sourceCube === undefined) {
    return undefined;
  }
  const [fieldOwner] = splitMember(field);
  const missingList = listed([...missingFacts].toSorted((a, b) => a.localeCompare(b)));
  const doesNot = missingFacts.size === 1 ? "doesn't" : "don't";
  const pronoun = incompatible.length === 1 ? "it" : "them";
  const reason = `${field} comes from ${sourceCube}, which ${missingList} ${doesNot} join.`;
  const hint = alternativesText(
    { field, view: reach.views.get(fieldOwner), sameView, facts: allFacts, pronoun },
    visible,
    reach,
  );
  return `Can't ${actionVerb(role)} ${listed(incompatible)} by ${field}: ${reason} ${hint}`;
}

/**
 * Checks a query or app dataset against the model's join graph and returns plain-words problems
 * for any field used to group or filter a metric whose fact cube(s) cannot reach that field.
 */
export function incompatibleSplitProblems(
  query: QueryParts,
  visible: VisibleSets,
  reach: JoinReach,
): string[] {
  const { measures, roles } = classifyQuery(query, visible.measures);
  if (measures.length === 0) {
    return [];
  }
  const problems: string[] = [];
  for (const [field, role] of roles) {
    const problem = problemForField({ field, role, measures, visible, reach });
    if (problem !== undefined) {
      problems.push(problem);
    }
  }
  return problems;
}

function fallbackJoinMessage(query: CubeQuery, visible: VisibleSets): string | undefined {
  const { measures, roles } = classifyQuery(query, visible.measures);
  const fields = [...roles.keys()];
  if (fields.length > 0 && measures.length > 0) {
    return `Can't group or filter ${listed(measures)} by ${listed(fields)}: those cubes aren't joined. Split or filter them by a shared dimension cube that every fact joins, such as a calendar cube.`;
  }
  if (measures.length > 1) {
    return `Can't query ${listed(measures)} together: those cubes aren't joined. Combine them in a multi-fact view over shared dimensions, or query them separately.`;
  }
  return undefined;
}

/**
 * Turns Cube's raw `Can't find join path` error into a plain-words `CommandError("invalid_input")`
 * naming the field, the metric(s), and visible shared alternatives. Passes other errors through.
 */
export async function translatedJoinError(
  error: unknown,
  request: { readonly query: CubeQuery; readonly readJoinReach?: () => Promise<JoinReach> },
  meta: JoinErrorMeta,
): Promise<unknown> {
  if (!isJoinPathError(error)) {
    return error;
  }
  const visible = visibleFromMeta(meta);
  const reach = await request.readJoinReach?.();
  const problems =
    reach === undefined ? [] : incompatibleSplitProblems(request.query, visible, reach);
  if (problems.length > 0) {
    return new CommandError("invalid_input", problems.join(" "), { cause: error });
  }
  const fallback = fallbackJoinMessage(request.query, visible);
  const message =
    fallback ?? (error instanceof Error ? error.message : "Those cubes can't be joined.");
  return new CommandError("invalid_input", message, { cause: error });
}
