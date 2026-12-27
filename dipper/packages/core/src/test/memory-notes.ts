// Notes held in memory, for unit tests. It is here and not beside the Postgres store so that no
// running Dipper can ever keep notes this way.
import type { BriefEntry, NoteFilter, NoteRecord, NoteStore, NoteSave } from "../notes/store.ts";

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
  {
    revisions,
    actions,
    superseded,
    withdrawn,
    erased,
  }: Pick<NoteRecord, "revisions" | "actions" | "superseded" | "withdrawn" | "erased">,
  clock: () => Date,
): string {
  let time = clock().getTime();
  for (const { at } of [
    ...revisions,
    ...actions,
    ...(superseded ? [superseded] : []),
    ...(withdrawn ? [withdrawn] : []),
    ...(erased ? [erased] : []),
  ]) {
    time = Math.max(time, Date.parse(at) + 1);
  }
  return new Date(time).toISOString();
}

function publications(notes: Map<string, NoteRecord>, note: NoteSave["note"]) {
  return note.corrects ? (notes.get(note.corrects.id)?.actions ?? []) : [];
}

function originalChanged(notes: Map<string, NoteRecord>, save: NoteSave): boolean {
  if (save.originalLive === undefined) {
    return false;
  }
  const target = save.note.corrects ? notes.get(save.note.corrects.id) : undefined;
  const prior = publications(notes, save.note);
  return (
    target?.withdrawn !== undefined ||
    target?.erased !== undefined ||
    prior.at(-1)?.revision !== save.originalLive
  );
}

function saveNote(notes: Map<string, NoteRecord>, save: NoteSave, clock: () => Date): boolean {
  const { note, revision, action } = save;
  const before = notes.get(note.id) ?? { ...note, version: 0, revisions: [], actions: [] };
  if (before.version !== note.version || originalChanged(notes, save)) {
    return false;
  }
  const prior = publications(notes, note);
  const at = timeOf({ ...before, actions: [...before.actions, ...prior] }, clock);
  notes.set(note.id, {
    ...before,
    version: note.version + 1,
    revisions: before.revisions.concat(revision ? { ...revision, at } : []),
    actions: before.actions.concat(action ? { ...action, at } : []),
  });
  return true;
}

function eraseNote(
  notes: Map<string, NoteRecord>,
  id: string,
  by: Pick<NonNullable<NoteRecord["erased"]>, "person" | "email" | "operation">,
  clock: () => Date,
): void {
  const before = notes.get(id);
  if (before === undefined || before.erased !== undefined) {
    return;
  }
  const at = timeOf(before, clock);
  notes.set(id, {
    ...before,
    version: before.version + 1,
    erased: { ...by, at },
    revisions: before.revisions.map(({ evidence: _dropped, ...revision }) => ({
      ...revision,
      body: { text: "" },
    })),
  });
}

function supersedeNote(
  notes: Map<string, NoteRecord>,
  { original, replacement, ...by }: Parameters<NoteStore["supersede"]>[1],
  clock: () => Date,
): boolean {
  const [before, next] = [notes.get(original.id), notes.get(replacement.id)];
  if (before?.version !== original.version || next?.version !== replacement.version) {
    return false;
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
  return true;
}

export function memoryNotes(clock: () => Date = () => new Date()): NoteStore {
  const workspaces = new Map<string, Map<string, NoteRecord>>();
  const briefs = new Map<string, Map<string, BriefEntry>>();
  const notesOf = (workspace: string): Map<string, NoteRecord> => {
    const notes = workspaces.get(workspace) ?? new Map<string, NoteRecord>();
    workspaces.set(workspace, notes);
    return notes;
  };
  const briefOf = (workspace: string): Map<string, BriefEntry> => {
    const map = briefs.get(workspace) ?? new Map<string, BriefEntry>();
    briefs.set(workspace, map);
    return map;
  };
  return {
    find: async (workspace, filter) =>
      Promise.resolve([...notesOf(workspace).values()].filter((note) => matches(note, filter))),
    save: async (workspace, save) => Promise.resolve(saveNote(notesOf(workspace), save, clock)),
    supersede: async (workspace, save) =>
      Promise.resolve(supersedeNote(notesOf(workspace), save, clock)),
    withdraw: async (workspace, { note, ...by }) => {
      const notes = notesOf(workspace);
      const before = notes.get(note.id);
      if (before?.version !== note.version) {
        return Promise.resolve(false);
      }
      const at = timeOf(before, clock);
      notes.set(note.id, {
        ...before,
        version: before.version + 1,
        withdrawn: { ...by, at, revision: note.revision },
      });
      return Promise.resolve(true);
    },
    erase: async (workspace, { id, ...by }) => {
      eraseNote(notesOf(workspace), id, by, clock);
      return Promise.resolve();
    },
    brief: async (workspace) =>
      Promise.resolve([...briefOf(workspace).values()].toSorted((a, b) => a.place - b.place)),
    setBrief: async (workspace, save) => {
      const map = briefOf(workspace);
      const existing = map.get(save.note);
      const place = existing?.place ?? map.size;
      map.set(save.note, { ...save, place, at: clock().toISOString() });
      return Promise.resolve();
    },
    removeBrief: async (workspace, note) => Promise.resolve(briefOf(workspace).delete(note)),
  };
}
