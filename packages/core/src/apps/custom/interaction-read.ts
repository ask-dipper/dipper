// Only the host records bridge responses. Do not copy rows, inputs, filters or preferences.
import Type, { type Static } from "typebox";
import { strict } from "../../strict.ts";

export const MAX_INTERACTION_READS = 32;
const Short = Type.String({ maxLength: 160 });
const Time = Type.Object(
  {
    dimension: Short,
    dateRange: Type.Optional(Type.Union([Short, Type.Tuple([Short, Short])])),
  },
  strict,
);
export const InteractionRead = Type.Object(
  {
    method: Type.String({ maxLength: 64 }),
    ok: Type.Boolean(),
    error: Type.Optional(Type.String({ maxLength: 240 })),
    rows: Type.Optional(Type.Integer({ minimum: 0 })),
    dataset: Type.Optional(Short),
    measures: Type.Optional(Type.Array(Short, { maxItems: 12 })),
    timeDimensions: Type.Optional(Type.Array(Time, { maxItems: 6 })),
  },
  strict,
);
export type InteractionRead = Static<typeof InteractionRead>;
export const InteractionReads = Type.Array(InteractionRead, { maxItems: MAX_INTERACTION_READS });
