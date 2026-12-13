import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { NoteHome, NoteView } from "./schema.ts";

export const NoteObject = Type.Object(
  {
    id: NoteHome,
    title: Type.String(),
    kind: Type.String(),
    audience: Type.String(),
    canEdit: Type.Boolean(),
    private: Type.Optional(Type.Boolean()),
    parent: Type.Optional(NoteHome),
    path: Type.Optional(Type.String()),
  },
  strict,
);
export type NoteObject = Static<typeof NoteObject>;
export const NoteObjects = Type.Array(NoteObject);
export const NoteEdge = Type.Object({ from: NoteHome, to: NoteHome }, strict);
export type NoteEdge = Static<typeof NoteEdge>;
export const LinkNote = Type.Object(
  { ...NoteEdge.properties, remove: Type.Optional(Type.Boolean()) },
  strict,
);
export type LinkNote = Static<typeof LinkNote>;
export const References = Type.Object(
  {
    object: NoteObject,
    owned: Type.Array(NoteView),
    children: NoteObjects,
    links: NoteObjects,
    mentionedIn: NoteObjects,
    usedBy: NoteObjects,
    dependsOn: NoteObjects,
  },
  strict,
);
export type References = Static<typeof References>;
