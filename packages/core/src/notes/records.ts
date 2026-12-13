import { records } from "../library/db.ts";
import { NoteRecord } from "./schema.ts";
import { NoteEdge } from "./object-schema.ts";

import { Pending } from "./suggestion-schema.ts";
export const pending = records("suggestions", Pending);
export const notes = records("notes", NoteRecord);
export const edges = records("note-links", NoteEdge);
export function edgeKey({ from, to }: NoteEdge): string {
  return JSON.stringify([from, to]);
}
