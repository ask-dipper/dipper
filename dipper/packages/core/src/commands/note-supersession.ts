// Which note replaced another (concept/business-context.md#notes). The mark shows only to a reader who
// can open the replacement now. To anyone else the original reads as if nothing had replaced it.
import { CommandError } from "../errors.ts";
import { titleOf } from "../notes/document.ts";
import type { NoteView } from "../notes/schema.ts";
import type { NoteRecord } from "../notes/store.ts";
import { checkedInTime, type CorrectionReader } from "./note-corrections.ts";

type Mark = NonNullable<NoteView["supersededBy"]>;

/** The marks this reader may see, by the original's ID. `loaded` saves reading a note again. */
export async function replacementsFor(
  desk: CorrectionReader,
  notes: readonly NoteRecord[],
  loaded: readonly NoteRecord[] = [],
): Promise<ReadonlyMap<string, Mark>> {
  const marks = new Map<string, Mark>();
  const replaced = notes.flatMap(({ id, superseded }) => (superseded ? [{ id, superseded }] : []));
  if (replaced.length === 0) {
    return marks;
  }
  const read = async (): Promise<void> => {
    const known = new Map(loaded.map((note) => [note.id, note]));
    const ids = new Set(replaced.map(({ superseded }) => superseded.by.id));
    const missing = [...ids].filter((id) => !known.has(id));
    for (const note of missing.length === 0 ? [] : await desk.targets(missing)) {
      known.set(note.id, note);
    }
    await Promise.all(
      replaced.map(async ({ id, superseded: { by, email, at } }) => {
        const replacement = known.get(by.id);
        const version = replacement?.revisions.find((each) => each.id === by.revision);
        if (replacement && version && (await desk.canOpen(replacement, by.revision))) {
          const { title } = titleOf(version.body, desk.mask);
          marks.set(id, { ...by, title, markedBy: email, markedAt: at });
        }
      }),
    );
  };
  try {
    await checkedInTime(read(), desk.remaining("read"));
  } catch {
    desk.unchecked?.();
  }
  // A check that ends late changes nothing already returned.
  return new Map(marks);
}

/** What any write on an older reading of a note is told, so a hidden replacement says nothing. */
export const outdated = (): CommandError =>
  new CommandError(
    "conflict",
    "The published note changed since this was written. Revise the published version.",
  );

/** Refuses to change a replaced note, naming the reason only to who can open the replacement. */
export async function notReplaced(
  desk: CorrectionReader,
  note: NoteRecord,
  reason: string,
): Promise<void> {
  if (note.superseded !== undefined) {
    const visible = (await replacementsFor(desk, [note])).has(note.id);
    throw visible ? new CommandError("conflict", reason) : outdated();
  }
}
