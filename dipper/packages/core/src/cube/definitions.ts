import Type, { type Static } from "typebox";
import { withSplitLimits, type ViewReach } from "./view-reach.ts";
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
  /** Include measures and dimensions marked meta.unlisted: true. False by default. */
  readonly includeUnlisted?: boolean;
  /** View reachability, used to annotate one-fact dimensions on multi-fact views. */
  readonly reach?: { readonly views: ReadonlyMap<string, ViewReach> };
}

/** Cube's measures, dimensions, and segments, with the titles and aliases people call them by. */
export function definitionsOf(
  meta: Meta,
  { includeUnlisted = false, reach }: DefinitionsOptions = {},
): Definition[] {
  // Hidden copies still belong to their original measure. Work out split limits
  // against all queryable measures before hiding unlisted definitions.
  const all = meta.cubes.flatMap((cube) =>
    withSplitLimits(reach?.views.get(cube.name), [
      ...cube.measures.map((member) => toDefinition(member, "measure")),
      ...cube.dimensions.map((member) => toDefinition(member, "dimension")),
      ...(cube.segments ?? []).map((member) => toDefinition(member, "segment")),
    ]),
  );
  const copies = Map.groupBy(
    all.filter((field) => field.kind === "measure" && field.copyOf !== undefined),
    (field) => field.copyOf,
  );
  return all
    .filter((field) => includeUnlisted || field.kind === "segment" || field.unlisted !== true)
    .map((field) => {
      const others = field.kind === "measure" ? copies.get(field.name) : undefined;
      return others === undefined ? field : { ...field, copies: others.map(({ name }) => name) };
    });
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
