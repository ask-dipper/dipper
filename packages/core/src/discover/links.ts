// Bookmarks and checklist choices refer to an instance of an item. Reusing
// its file name later must never carry over a reader's verification.
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import type { DatabaseSync } from "node:sqlite";
import Type from "typebox";
import { changeLibrary, records } from "../library/db.ts";
import { checklists } from "./collection-store.ts";

export const bookmarks = records("bookmarks", Type.Array(Type.String()));

export function saveForLater(ctx: Context, id: string, saved: boolean): void {
  const person = personOf(ctx);
  changeLibrary(ctx, (db) => {
    const ids = new Set(bookmarks.get(db, person));
    if (saved) {
      ids.add(id);
    } else {
      ids.delete(id);
    }
    bookmarks.put(db, person, [...ids]);
  });
}

export function unlinkItems(db: DatabaseSync, removed: ReadonlySet<string>): void {
  for (const { id, value } of bookmarks.entries(db)) {
    const kept = value.filter((item) => !removed.has(item));
    if (kept.length !== value.length) {
      bookmarks.put(db, id, kept);
    }
  }
  for (const list of checklists.all(db)) {
    const choices = list.choices.filter(
      (choice) =>
        !removed.has(choice.item) &&
        (choice.app === undefined || !removed.has(`app:${choice.app}`)),
    );
    if (choices.length !== list.choices.length) {
      checklists.put(db, list.id, { ...list, choices, version: list.version + 1 });
    }
  }
}
