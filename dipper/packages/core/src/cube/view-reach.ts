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

/** Mark each dimension that can only split some of the measures in this catalog. */
export function withSplitLimits<
  T extends {
    readonly kind: "metric" | "measure" | "segment" | "dimension";
    readonly name: string;
  },
>(view: ViewReach | undefined, fields: T[]): T[] {
  if (view?.isMultiFact !== true) {
    return fields;
  }
  const measures = fields
    .filter(({ kind }) => kind === "measure" || kind === "metric")
    .map(({ name }) => ({ name, short: shortName(name) }));
  return fields.map((field) => {
    if (field.kind !== "dimension") {
      return field;
    }
    const short = shortName(field.name);
    const compatible = measures.filter((measure) => view.canSplit(measure.short, short));
    return compatible.length === measures.length
      ? field
      : { ...field, splitsOnly: compatible.map(({ name }) => name) };
  });
}
