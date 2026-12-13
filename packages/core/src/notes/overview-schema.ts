import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { NoteObject, NoteObjects } from "./object-schema.ts";
import { NoteView, NoteHome } from "./schema.ts";

export const OverviewTarget = Type.Object({ id: NoteHome }, strict);
const Upstream = Type.Object(
  { ...NoteObject.properties, definition: Type.String(), via: NoteHome },
  strict,
);
export const Overview = Type.Object(
  {
    object: NoteObject,
    definition: Type.String(),
    dependencies: Type.Array(Upstream),
    usedBy: NoteObjects,
    notes: Type.Array(NoteView),
    changes: Type.Array(Type.String()),
    evidenceKey: Type.String(),
    cached: Type.Boolean(),
    wordingModel: Type.Optional(Type.String()),
  },
  strict,
);
export type Overview = Static<typeof Overview>;
export const Reword = Type.Object(
  { id: NoteHome, evidenceKey: Type.Optional(Type.String({ pattern: "^[a-f0-9]{64}$" })) },
  strict,
);
export type Reword = Static<typeof Reword>;
export const Wording = Type.Union([
  Type.Object(
    { state: Type.Enum(["Disabled", "Unavailable", "Changed", "Capped"] as const) },
    strict,
  ),
  Type.Object(
    {
      state: Type.Literal("Ready"),
      evidenceKey: Type.String(),
      model: Type.String(),
      sources: Type.Array(NoteHome),
      text: Type.String(),
      cached: Type.Boolean(),
    },
    strict,
  ),
]);
export type Wording = Static<typeof Wording>;
