import { DatasetResult } from "@dipper/core/browser";
import Type, { type Static } from "typebox";

const Name = Type.String({ minLength: 1, maxLength: 300 });
const Category = Type.Object(
  { member: Name, value: Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]) },
  { additionalProperties: false },
);
const Bucket = Type.Object(
  { member: Name, granularity: Name, start: Name },
  { additionalProperties: false },
);

const Point = Type.Object(
  {
    value: Type.Number(),
    comparison: Type.Optional(
      Type.Object(
        {
          value: Type.Number(),
          /** Left out when the comparison lines up by category, which is the selection's own. */
          bucket: Type.Optional(Bucket),
          dates: DatasetResult.properties.current.properties.dates,
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

const market = {
  level: Type.Optional(
    Type.Union([Type.Literal("state"), Type.Literal("county"), Type.Literal("city")]),
  ),
  state: Type.Optional(Type.String({ pattern: "^[A-Z]{2}$" })),
  name: Name,
  value: Type.Number(),
  markets: Type.Integer({ minimum: 1 }),
};
const Metro = Type.Union([
  Type.Object({ ...market, average: Type.Number() }, { additionalProperties: false }),
  Type.Object(
    {
      ...market,
      index: Type.Object(
        {
          population: Name,
          residents: Type.Number({ exclusiveMinimum: 0 }),
          score: Type.Number({ minimum: 0 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
]);

/** Published chart selection. Bars, dated line points and metros share the same envelope. */
export const BarSelection = Type.Object(
  {
    derivedPeriod: Type.Optional(Type.Union([Type.Literal("current"), Type.Literal("comparison")])),
    point: Type.Optional(Point),
    /** The value a bar shows, with its comparison. A line point keeps its own in `point`. */
    displayed: Type.Optional(Point),
    metro: Type.Optional(Metro),
    label: Type.String({ minLength: 1, maxLength: 2000 }),
    app: Name,
    component: Name,
    dataset: Name,
    metric: Name,
    categories: Type.Optional(Type.Array(Category)),
    bucket: Type.Optional(Bucket),
    dateMember: Type.Optional(Name),
    dates: DatasetResult.properties.current.properties.dates,
    inputs: Type.Record(Type.String(), Type.Unknown()),
  },
  { additionalProperties: false },
);

export type BarSelection = Readonly<
  Omit<Static<typeof BarSelection>, "categories" | "bucket" | "inputs">
> & {
  readonly categories?: readonly Readonly<Static<typeof Category>>[];
  readonly bucket?: Readonly<Static<typeof Bucket>>;
  readonly inputs: Readonly<Record<string, unknown>>;
};
