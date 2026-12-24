// The shape Cube metadata readers use to describe which measures a view dimension can split.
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

/** The part of the join graph needed to explain Cube query failures. */
export interface JoinReach {
  readonly cubes: { has(name: string): boolean };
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
