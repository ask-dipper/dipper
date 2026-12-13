import { personOf } from "../commands/person.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { noteDetail, visibleNotes } from "./access.ts";
import { notes, edges, edgeKey } from "./records.ts";
import type { NoteContext } from "./objects.ts";
import type { NoteObject, References, LinkNote } from "./object-schema.ts";
import type { NoteView } from "./schema.ts";

function node(note: NoteView): NoteObject {
  const { id, title, canEdit, audience } = note;
  return { id, kind: "Note", title, canEdit, audience };
}
function unknownObject(): CommandError {
  return new CommandError("not_found", "This item is unavailable.");
}
function objects(ctx: NoteContext, visible: NoteView[]): Map<string, NoteObject> {
  const values = new Map<string, NoteObject>();
  for (const { object } of ctx.objects.values()) {
    values.set(object.id, object);
  }
  for (const note of visible) {
    values.set(note.id, node(note));
  }
  return values;
}
export function references(ctx: NoteContext, id: string): References {
  const visible = visibleNotes(ctx);
  const accessible = objects(ctx, visible);
  const object = accessible.get(id);
  if (!object) {
    throw unknownObject();
  }
  const links: NoteObject[] = [],
    mentionedIn: NoteObject[] = [];
  for (const edge of edges.list(ctx)) {
    const from = accessible.get(edge.from),
      to = accessible.get(edge.to);
    if (from && to) {
      if (from.id === id) {
        links.push(to);
      }
      if (to.id === id) {
        mentionedIn.push(from);
      }
    }
  }
  const entries = [...ctx.objects.values()];
  const dependencies = ctx.objects.get(id)?.dependencies ?? [];
  return {
    object,
    owned: visible.filter((n) => n.home === id),
    links,
    mentionedIn,
    children: entries.filter((row) => row.object.parent === id).map((row) => row.object),
    dependsOn: dependencies.flatMap((key) => accessible.get(key) ?? []),
    usedBy: entries.filter((row) => row.dependencies.includes(id)).map((row) => row.object),
  };
}
export function linkNote(ctx: NoteContext, input: LinkNote): References {
  const { from, to, remove } = input;
  if (from === to) {
    throw invalidInput("Choose a different item.");
  }
  changeLibrary(ctx, (db) => {
    const endpoint = (id: string): NoteObject | undefined =>
      id.startsWith("note:")
        ? node(noteDetail(ctx, notes.get(db, id)))
        : ctx.objects.get(id)?.object;
    const source = endpoint(from),
      target = endpoint(to);
    if (!source || !target) {
      throw unknownObject();
    }
    if (!source.canEdit) {
      throw new CommandError(
        "forbidden",
        "Only an editor of the linking item can change its links.",
      );
    }
    const key = edgeKey(input);
    if (remove === true) {
      edges.remove(db, key);
    } else {
      edges.put(db, key, { from, to, owner: personOf(ctx) });
    }
  });
  return references(ctx, from);
}
