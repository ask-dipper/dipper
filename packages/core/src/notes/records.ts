import { records } from "../library/db.ts";
import { NoteRecord } from "./schema.ts";
import { NoteEdge } from "./object-schema.ts";

import { Pending } from "./suggestion-schema.ts";
import { Broken } from "./health-schema.ts";
import Type from "typebox";
import { strict } from "../strict.ts";
export const wordings = records(
  "overview-wording",
  Type.Object(
    {
      slot: Type.String(),
      model: Type.String(),
      key: Type.String(),
      sources: Type.Array(Type.String()),
      text: Type.String(),
    },
    strict,
  ),
);
export const latestChanges = records(
  "object-changes",
  Type.Object({ id: Type.String(), at: Type.String() }, strict),
);
export const broken = records("broken-links", Broken);
const StoredEdge = Type.Object(
  { ...NoteEdge.properties, owner: Type.Optional(Type.String()) },
  strict,
);
export const pending = records("suggestions", Pending);
export const notes = records("notes", NoteRecord);
export const edges = records("note-links", StoredEdge);
export function edgeKey({ from, to }: NoteEdge): string {
  return JSON.stringify([from, to]);
}
