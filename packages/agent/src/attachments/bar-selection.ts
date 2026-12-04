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

/** A published app bar, as described by the browser, not an authority to access its data. */
export const BarSelection = Type.Object(
  {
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
