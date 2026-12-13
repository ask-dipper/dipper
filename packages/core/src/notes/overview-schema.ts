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
  },
  strict,
);
export type Overview = Static<typeof Overview>;
