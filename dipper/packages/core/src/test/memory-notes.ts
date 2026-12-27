// Notes held in memory, for unit tests. It is here and not beside the Postgres store so that no
// running Dipper can ever keep notes this way.
import type { NoteFilter, NoteRecord, NoteStore } from "../notes/store.ts";

function matches(note: NoteRecord, { ids, subjects }: NoteFilter): boolean {
  return (
    (ids === undefined || ids.includes(note.id)) &&
    (subjects === undefined ||
      subjects.some(({ kind, id }) =>
        note.subjects.some((each) => each.kind === kind && each.id === id),
      ))
  );
}

/** Never earlier than what the note already records, as Postgres has it. */
function timeOf({ revisions, actions }: NoteRecord, clock: () => Date): string {
  const times = [...revisions, ...actions].map(({ at }) => at);
  return [clock().toISOString(), ...times].toSorted().at(-1) ?? "";
}

export function memoryNotes(clock: () => Date = () => new Date()): NoteStore {
  const workspaces = new Map<string, Map<string, NoteRecord>>();
  const notesOf = (workspace: string): Map<string, NoteRecord> => {
    const notes = workspaces.get(workspace) ?? new Map<string, NoteRecord>();
    workspaces.set(workspace, notes);
    return notes;
  };
  return {
    find: async (workspace, filter) =>
      Promise.resolve([...notesOf(workspace).values()].filter((note) => matches(note, filter))),
    save: async (workspace, { note, revision, action }) => {
      const notes = notesOf(workspace);
      const before = notes.get(note.id) ?? { ...note, version: 0, revisions: [], actions: [] };
      if (before.version !== note.version) {
        return Promise.resolve(false);
      }
      const at = timeOf(before, clock);
      notes.set(note.id, {
        ...before,
        version: note.version + 1,
        revisions: before.revisions.concat(revision ? { ...revision, at } : []),
        actions: before.actions.concat(action ? { ...action, at } : []),
      });
      return Promise.resolve(true);
    },
  };
}
