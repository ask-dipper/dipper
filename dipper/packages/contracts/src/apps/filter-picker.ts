import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Input } from "./schema.ts";
const Field = Type.Object({ name: Type.String(), title: Type.String() }, strict);
const Target = Type.Object(
  {
    card: Type.String(),
    source: Type.String(),
    input: Type.String(),
    connected: Type.Boolean(),
    field: Type.Union([Type.String(), Type.Null()]),
    fields: Type.Array(Field),
    reason: Type.Optional(Type.String()),
  },
  strict,
);
export const FilterPicker = Type.Object(
  {
    inputs: Type.Record(Type.String(), Input),
    targets: Type.Array(Target),
    cubes: Type.Array(
      Type.Object(
        { ...Field.properties, section: Type.Optional(Type.String()), segments: Type.Array(Field) },
        strict,
      ),
    ),
  },
  strict,
);
export type FilterPicker = Static<typeof FilterPicker>;
