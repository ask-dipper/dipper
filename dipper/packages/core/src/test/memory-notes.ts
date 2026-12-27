// Notes held in memory, for unit tests. It is here and not beside the Postgres store so that no
// running Dipper can ever keep notes this way.
import type { NoteFilter, NoteRecord, NoteStore, NoteSave } from "../notes/store.ts";

function matches(note: NoteRecord, { ids, subjects, correcting }: NoteFilter): boolean {
  return (
    (correcting === undefined ||
      (note.corrects !== undefined &&
        correcting.includes(note.corrects.id) &&
        note.actions.length > 0)) &&
    (ids === undefined || ids.includes(note.id)) &&
    (subjects === undefined ||
      subjects.some(({ kind, id }) =>
        note.subjects.some((each) => each.kind === kind && each.id === id),
      ))
  );
}

/** At least one millisecond after the previous save, as in Postgres. */
function timeOf(
  { revisions, actions }: Pick<NoteRecord, "revisions" | "actions">,
  clock: () => Date,
): string {
  let time = clock().getTime();
  for (const { at } of [...revisions, ...actions]) {
    time = Math.max(time, Date.parse(at) + 1);
  }
  return new Date(time).toISOString();
}

function publications(notes: Map<string, NoteRecord>, note: NoteSave["note"]) {
  return note.corrects ? (notes.get(note.corrects.id)?.actions ?? []) : [];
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
    save: async (workspace, { note, revision, action, originalLive }) => {
      const notes = notesOf(workspace);
      const before = notes.get(note.id) ?? { ...note, version: 0, revisions: [], actions: [] };
      if (before.version !== note.version) {
        return Promise.resolve(false);
      }
      const prior = publications(notes, note);
      if (originalLive !== undefined && prior.at(-1)?.revision !== originalLive) {
        return Promise.resolve(false);
      }
      const at = timeOf({ ...before, actions: [...before.actions, ...prior] }, clock);
      notes.set(note.id, {
        ...before,
        version: note.version + 1,
        revisions: before.revisions.concat(revision ? { ...revision, at } : []),
        actions: before.actions.concat(action ? { ...action, at } : []),
      });
      return Promise.resolve(true);
    },
    supersede: async (workspace, { original, replacement, ...by }) => {
      const notes = notesOf(workspace);
      const [before, next] = [notes.get(original.id), notes.get(replacement.id)];
      if (before?.version !== original.version || next?.version !== replacement.version) {
        return Promise.resolve(false);
      }
      const at = timeOf(
        {
          revisions: [...before.revisions, ...next.revisions],
          actions: [...before.actions, ...next.actions],
        },
        clock,
      );
      const { id, revision } = replacement;
      const superseded = { ...by, at, revision: original.revision, by: { id, revision } };
      notes.set(original.id, { ...before, version: before.version + 1, superseded });
      notes.set(id, { ...next, version: next.version + 1 });
      return Promise.resolve(true);
    },
  };
}
