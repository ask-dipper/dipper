// Resolve citations for this reader without following links on linked notes. A failed check
// leaves no trace on the citing note. All the links on a list or history share one lookup.
import { CommandError, invalidInput } from "../errors.ts";
import { publicationOf } from "../notes/history.ts";
import type { EvidenceLink, NoteView } from "../notes/schema.ts";
import type { NoteRecord, NoteRevision } from "../notes/store.ts";
import type { SubjectResolver } from "./subjects.ts";

export interface EvidenceReader {
  readonly resolve: SubjectResolver;
  readonly targets: (ids: string[]) => Promise<NoteRecord[]>;
}

type Visible = NonNullable<NoteView["evidence"]>[number];

async function visible(
  resolve: SubjectResolver,
  notes: Map<string, NoteRecord>,
  link: EvidenceLink,
): Promise<Visible | undefined> {
  if (link.kind === "note") {
    const note = notes.get(link.id);
    return note &&
      publicationOf(note, link.revision) &&
      note.revisions.some((each) => each.id === link.revision)
      ? link
      : undefined;
  }
  try {
    const target = await resolve({ kind: link.kind, id: link.id });
    if (!target) {
      return undefined;
    }
    return link.kind === "analysis" && link.revision !== target.revision
      ? { ...link, changed: true }
      : link;
  } catch {
    return undefined;
  }
}

async function readable({ resolve, targets }: EvidenceReader, links: EvidenceLink[]) {
  const ids = links.filter((link) => link.kind === "note").map((link) => link.id);
  const found = ids.length ? await targets([...new Set(ids)]) : [];
  const notes = new Map(found.map((note) => [note.id, note]));
  const result = await Promise.all(links.map(async (link) => visible(resolve, notes, link)));
  return new Map(links.map((link, index) => [link, result[index]]));
}

type EvidenceOf = (revision: NoteRevision) => Pick<NoteView, "evidence">;

export async function evidenceFor(
  reader: EvidenceReader,
  revisions: NoteRevision[],
): Promise<EvidenceOf> {
  const seen = await readable(
    reader,
    revisions.flatMap((each) => each.evidence ?? []),
  );
  return (revision) => {
    const evidence = revision.evidence
      ?.map((link) => seen.get(link))
      .filter((link) => link !== undefined);
    return evidence !== undefined && evidence.length > 0 ? { evidence } : {};
  };
}

const key = (link: EvidenceLink): string =>
  `${link.kind}:${link.id}:${"revision" in link ? link.revision : ""}`;

/** New citations must be current. A previously cited analysis keeps its exact revision even
 * when it has changed. Omit the list on revision to carry forward only links still visible. */
export async function checkedEvidence(
  reader: EvidenceReader,
  asked: EvidenceLink[] | undefined,
  previous: EvidenceLink[] = [],
): Promise<Pick<NoteRevision, "evidence">> {
  const links = asked ?? previous;
  if (new Set(links.map(key)).size !== links.length) {
    throw invalidInput("Give each piece of evidence only once.");
  }
  const seen = await readable(reader, links);
  const pinned = new Set(previous.map(key));
  const evidence = links.filter((link) => {
    const shown = seen.get(link);
    return shown !== undefined && (!("changed" in shown) || pinned.has(key(link)));
  });
  if (asked && evidence.length !== asked.length) {
    throw new CommandError("not_found", "No accessible evidence has that reference.");
  }
  return evidence.length ? { evidence } : {};
}
