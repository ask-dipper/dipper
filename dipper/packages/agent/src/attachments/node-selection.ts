import { DatasetResult } from "@dipper/core/browser";
import Type, { type Static } from "typebox";

const Name = Type.String({ minLength: 1, maxLength: 300 });

const NodeParent = Type.Object(
  {
    id: Name,
    label: Name,
    relation: Type.Union([
      Type.Literal("sum"),
      Type.Literal("signed_sum"),
      Type.Literal("product"),
      Type.Literal("quotient"),
      Type.Literal("formula"),
      Type.Literal("directional"),
    ]),
    sign: Type.Optional(Type.Union([Type.Literal("add"), Type.Literal("subtract")])),
  },
  { additionalProperties: false },
);

/**
 * A published driver-tree node, as described by the browser, not an authority to access its data.
 * Carries structural identity and resolved dates/inputs only, never computed numeric figures.
 */
export const DriverNodeSelection = Type.Object(
  {
    label: Type.String({ minLength: 1, maxLength: 2000 }),
    app: Name,
    component: Name,
    nodeId: Name,
    nodePath: Type.Array(Name, { minItems: 1, maxItems: 10 }),
    dataset: Name,
    metric: Name,
    subtitle: Type.Optional(Name),
    parent: Type.Optional(NodeParent),
    dateMember: Type.Optional(Name),
    dates: DatasetResult.properties.current.properties.dates,
    comparisonDates: Type.Optional(DatasetResult.properties.current.properties.dates),
    inputs: Type.Record(Type.String(), Type.Unknown()),
  },
  { additionalProperties: false },
);

export type DriverNodeSelection = Readonly<
  Omit<Static<typeof DriverNodeSelection>, "nodePath" | "parent" | "inputs">
> & {
  readonly nodePath: readonly string[];
  readonly parent?: Readonly<Static<typeof NodeParent>>;
  readonly inputs: Readonly<Record<string, unknown>>;
};
