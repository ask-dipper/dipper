// The notes store for tests, in memory.
import type { contextFor } from "@dipper/core";

export type Stores = NonNullable<NonNullable<Parameters<typeof contextFor>[3]>["stores"]>;
type NoteStore = NonNullable<Stores["notes"]>;
export type NoteRecord = Awaited<ReturnType<NoteStore["find"]>>[number];

export function notesInMemory(notes: Map<string, NoteRecord>): NoteStore {
  return {
    find: async (_workspace, { ids }) =>
      Promise.resolve([...notes.values()].filter((note) => ids?.includes(note.id) ?? true)),
    save: async (_workspace, { note, revision, action }) => {
      const at = new Date().toISOString();
      const before = notes.get(note.id) ?? { ...note, revisions: [], actions: [] };
      notes.set(note.id, {
        ...before,
        version: note.version + 1,
        revisions: before.revisions.concat(revision ? { ...revision, at } : []),
        actions: before.actions.concat(action ? { ...action, at } : []),
      });
      return Promise.resolve(true);
    },
    supersede: async () => Promise.reject(new Error("No test here replaces a note.")),
    withdraw: async () => Promise.reject(new Error("No test here withdraws a note.")),
    erase: async () => Promise.reject(new Error("No test here erases a note.")),
  };
}
