import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
export const Field = Type.Object(
  {
    name: Type.String(),
    title: Type.String(),
    kind: Type.Enum(["Metric", "Dimension", "Segment"] as const),
  },
  strict,
);
export type Field = Static<typeof Field>;
export const Fields = Type.Array(Field);
