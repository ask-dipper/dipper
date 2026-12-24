// A web reply before the caller checks the result against a particular command's schema.
import Type, { type Static } from "typebox";

export const CommandEnvelope = Type.Union([
  Type.Object({
    ok: Type.Literal(true),
    result: Type.Unknown(),
    asOf: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  }),
  Type.Object({
    ok: Type.Literal(false),
    error: Type.Object({ code: Type.String(), message: Type.String() }),
  }),
]);
export type CommandEnvelope = Static<typeof CommandEnvelope>;
