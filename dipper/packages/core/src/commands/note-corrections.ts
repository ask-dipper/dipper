// A correction is a note of its own. Only follow one hop, never the words or
// evidence of a whole chain. Required subjects are identical at both ends.
import { CommandError } from "../errors.ts";
import { titleOf, wordsOf } from "../notes/document.ts";
import { knownBy, lastPublished, liveRevision, publicationOf } from "../notes/history.ts";
import type { ExactVersion, NoteView } from "../notes/schema.ts";
import type { NoteRecord, NoteFilter } from "../notes/store.ts";
import type { EvidenceReader } from "./note-evidence.ts";

export interface CorrectionReader extends EvidenceReader {
  /** Already authorized during this save or preview, not a second lookup after it. */
  readonly originals: Map<string, NoteRecord>;
  readonly find: (filter: NoteFilter) => Promise<NoteRecord[]>;
}

export async function checkedInTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unavailable = () =>
    new CommandError("upstream", "Dipper can't check this note right now. Try again.");
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(unavailable());
    }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } catch {
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
}

const missing = () => new CommandError("not_found", "No accessible note has that ID.");

function detail(
  desk: CorrectionReader,
  original: NoteRecord,
  target: ExactVersion,
  historical = false,
) {
  const action = publicationOf(original, target.revision);
  const version = original.revisions.find((each) => each.id === target.revision);
  const live = historical ? lastPublished(original) : liveRevision(original);
  if (!action || !version || live === undefined) {
    throw missing();
  }
  const text = version.body.text;
  const link = {
    ...target,
    title: titleOf(version.body, desk.mask).title,
    author: version.email,
    publishedAt: action.at,
    ...(target.revision !== live && { newer: true as const }),
  };
  // Mask before truncating so even a half address can't pass through.
  const excerpt = Array.from(desk.mask(text)).slice(0, 180).join("");
  return {
    words: wordsOf(version.body),
    link,
    preview: desk.mask({
      ...link,
      excerpt,
      ...(version.person === desk.me.person && { author: "Your note" }),
    }),
    live,
    ...(version.body.audience && { audience: version.body.audience }),
    subjects: original.subjects,
  };
}

/** Only an already published version may become a correction target. */
export async function originalFor(
  desk: CorrectionReader,
  target: ExactVersion,
  creating = false,
): Promise<ReturnType<typeof detail>> {
  const [note] = await checkedInTime(desk.targets([target.id]), desk.remaining("save"));
  const allowed =
    note &&
    publicationOf(note, target.revision) &&
    checkedInTime(desk.canOpen(note, target.revision), desk.remaining("save"));
  const visible = creating ? await allowed?.catch(() => false) : await allowed;
  if (creating && visible !== true) {
    throw new CommandError(
      "not_found",
      "Original note not found or can’t be checked right now. Try again.",
    );
  }
  if (!note || visible !== true) {
    throw missing();
  }
  desk.originals.set(note.id, note);
  return detail(desk, note, target);
}

type Attribution = NonNullable<NoteView["correctedBy"]>[number];
const key = ({ id, revision }: ExactVersion) => `${id}:${revision}`;

async function incoming(
  desk: CorrectionReader,
  notes: NoteRecord[],
  time: string | undefined,
  loaded?: NoteRecord[],
) {
  const ids = new Set(notes.filter((n) => n.actions.length).map((n) => n.id));
  const byTarget = new Map<string, Attribution[]>();
  if (!ids.size) {
    return byTarget;
  }
  const records =
    loaded?.filter((n) => n.corrects !== undefined && ids.has(n.corrects.id)) ??
    (await desk.find({ correcting: [...ids] }));
  await Promise.all(
    records.map(async (record) => {
      const { id, corrects } = record;
      const cut = knownBy(record, time);
      const live = liveRevision(cut);
      const action = live === undefined ? undefined : publicationOf(cut, live);
      const version = cut.revisions.find((each) => each.id === live);
      if (!corrects || !action || !version || !(await desk.canOpen(record, version.id))) {
        return;
      }
      const at = key(corrects);
      const links = byTarget.get(at) ?? [];
      links.push({
        id,
        revision: action.revision,
        title: titleOf(version.body, desk.mask).title,
        author: action.email,
        publishedAt: action.at,
      });
      byTarget.set(at, links);
    }),
  );
  for (const list of byTarget.values()) {
    list.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id));
  }
  return byTarget;
}

async function outgoing(
  desk: CorrectionReader,
  notes: NoteRecord[],
  time: string | undefined,
  loaded?: NoteRecord[],
) {
  const targets = [
    ...new Map(
      notes.flatMap((note) => note.corrects ?? []).map((target) => [key(target), target]),
    ).values(),
  ];
  const byTarget = new Map<string, NonNullable<NoteView["corrects"]>>();
  if (!targets.length) {
    return byTarget;
  }
  const ids = [...new Set(targets.map((t) => t.id))].filter((id) => !desk.originals.has(id));
  const records = loaded ?? [
    ...desk.originals.values(),
    ...(ids.length ? await desk.targets(ids) : []),
  ];
  const originals = new Map(records.map((note) => [note.id, note]));
  await Promise.all(
    targets.map(async (target) => {
      const whole = originals.get(target.id);
      const original = whole && knownBy(whole, time);
      if (
        whole &&
        original &&
        publicationOf(original, target.revision) &&
        (await desk.canOpen(whole, target.revision))
      ) {
        byTarget.set(key(target), detail(desk, original, target, true).link);
      }
    }),
  );
  return byTarget;
}

/** One indexed reverse lookup and one forward batch, alongside evidence. */
export async function correctionsFor(
  desk: CorrectionReader,
  notes: NoteRecord[],
  time: string | undefined,
  loaded?: NoteRecord[],
): Promise<
  (
    note: NoteRecord,
    revision: string,
  ) => Pick<NoteView, "corrects" | "correctedBy" | "moreCorrections">
> {
  const omit = () => {
    desk.unchecked?.();
    return undefined;
  };
  const [forward, reverse] = await Promise.all([
    checkedInTime(outgoing(desk, notes, time, loaded), desk.remaining("read")).catch(omit),
    checkedInTime(incoming(desk, notes, time, loaded), desk.remaining("read")).catch(omit),
  ]);
  return (note: NoteRecord, revision: string) => {
    const corrects = note.corrects && forward?.get(key(note.corrects));
    const visible = reverse?.get(key({ id: note.id, revision }));
    return {
      ...(corrects && { corrects }),
      ...(visible && {
        correctedBy: visible.slice(0, 20),
        ...(visible.length > 20 && { moreCorrections: true as const }),
      }),
    };
  };
}
