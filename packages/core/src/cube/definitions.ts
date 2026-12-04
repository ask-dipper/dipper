import Type, { type Static } from "typebox";
import type { ModelReach, ViewReach } from "../model/view-reach.ts";
import { STANDARD_GRANULARITIES } from "./schema.ts";
import type { Meta } from "./client.ts";
import { titleOf, wordingOf, type MetaMember } from "./wording.ts";

export const Definition = Type.Object({
  name: Type.String({
    description: "The name to use in a query or a dataset, such as orders.net_revenue.",
  }),
  kind: Type.Enum(["measure", "dimension", "segment"], {
    description:
      "measure: a number Cube adds up, such as revenue. dimension: a value to group or filter by, such as a channel or a date. segment: a filter saved in the model, for a query's segments.",
  }),
  title: Type.String({ description: "The name people see." }),
  description: Type.Optional(Type.String({ description: "What it means, from the Cube model." })),
  aliases: Type.Optional(
    Type.Array(Type.String(), {
      description: "Other words people use for it, such as sales for net revenue.",
    }),
  ),
  exact: Type.Optional(
    Type.Literal(true, { description: "The text names it by its title or an alias." }),
  ),
  granularities: Type.Optional(
    Type.Array(Type.String(), {
      description: "For a date, the periods it can be grouped by, such as day, week, or month.",
    }),
  ),
  unlisted: Type.Optional(
    Type.Literal(true, {
      description:
        "Hidden by default from browsing and discovery, while still queryable by apps and queries.",
    }),
  ),
  copyOf: Type.Optional(
    Type.String({
      description:
        "The metric this one holds the same number as, such as sales.net_revenue. It means what that metric means: read that metric's definition before you use this one.",
    }),
  ),
  copies: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Unlisted metrics that hold this same number in a summary cube, such as a daily scorecard. Query one only to read it beside that cube's other metrics. It has that cube's dimensions, not this metric's.",
    }),
  ),
  splitsOnly: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "On a multi-fact view, the metrics this dimension can split or filter when it cannot split every metric in the view.",
    }),
  ),
});
export type Definition = Static<typeof Definition>;

interface DefinitionsOptions {
  /** Include measures marked meta.unlisted: true. False by default. */
  readonly includeUnlisted?: boolean;
  /** View reachability, used to annotate one-fact dimensions on multi-fact views. */
  readonly reach?: ModelReach;
}

function shortName(name: string): string {
  const dot = name.indexOf(".");
  return dot === -1 ? name : name.slice(dot + 1);
}

function splitsOnlyFor(
  cube: Meta["cubes"][number],
  dimensionName: string,
  view: ViewReach | undefined,
): string[] | undefined {
  if (view?.isMultiFact !== true || cube.measures.length === 0) {
    return undefined;
  }
  const dimShort = shortName(dimensionName);
  const compatible = cube.measures
    .filter((measure) => view.canSplit(shortName(measure.name), dimShort))
    .map(({ name }) => name);
  return compatible.length === cube.measures.length ? undefined : compatible;
}

function dimensionDefinition(
  member: MetaMember,
  cube: Meta["cubes"][number],
  view: ViewReach | undefined,
): Definition {
  const definition = toDefinition(member, "dimension");
  const splitsOnly = splitsOnlyFor(cube, member.name, view);
  return splitsOnly === undefined ? definition : { ...definition, splitsOnly };
}

/** Cube's measures, dimensions, and segments, with the titles and aliases people call them by. */
export function definitionsOf(
  meta: Meta,
  { includeUnlisted = false, reach }: DefinitionsOptions = {},
): Definition[] {
  const copies = copiesOf(meta);
  return meta.cubes.flatMap((cube) => {
    const view = reach?.views.get(cube.name);
    return [
      ...cube.measures
        .filter((member) => includeUnlisted || wordingOf(member.meta).unlisted !== true)
        .map((member) => withCopies(toDefinition(member, "measure"), copies.get(member.name))),
      ...cube.dimensions.map((member) => dimensionDefinition(member, cube, view)),
      ...(cube.segments ?? []).map((member) => toDefinition(member, "segment")),
    ];
  });
}

/** The measures that say they copy each metric, by that metric's name. */
function copiesOf(meta: Meta): Map<string | undefined, MetaMember[]> {
  const measures = meta.cubes.flatMap((cube) => cube.measures);
  return Map.groupBy(measures, (measure) => wordingOf(measure.meta).copyOf);
}

function withCopies(definition: Definition, copies: readonly MetaMember[] = []): Definition {
  return copies.length === 0
    ? definition
    : { ...definition, copies: copies.map(({ name }) => name) };
}

function toDefinition(member: MetaMember, kind: Definition["kind"]): Definition {
  const { name, description, type, granularities = [] } = member;
  // Aliases that aren't a list of words are skipped.
  const { aliases, unlisted, copyOf } = wordingOf(member.meta);
  return {
    name,
    kind,
    title: titleOf(member),
    ...(description === undefined ? {} : { description }),
    ...(aliases === undefined ? {} : { aliases }),
    ...(unlisted === true ? { unlisted: true } : {}),
    ...(copyOf === undefined ? {} : { copyOf }),
    ...(type === "time"
      ? { granularities: [...STANDARD_GRANULARITIES, ...granularities.map((g) => g.name)] }
      : {}),
  };
}
