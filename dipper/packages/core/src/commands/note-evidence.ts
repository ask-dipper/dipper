// Resolve citations once for this reader. Never follow links on a linked note. An unchecked
// target is invisible on reads, but is NOT permission to drop a link from an author's draft.
import { createHash } from "node:crypto";
import { canonical } from "../json.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { titleOf } from "../notes/document.ts";
import { deliveryOf } from "./note-delivery.ts";
import { publicationOf } from "../notes/history.ts";
import type { EvidenceLink, NoteView } from "../notes/schema.ts";
import type { NoteRecord, NoteRevision } from "../notes/store.ts";
import type { Audience } from "../schema/document.ts";
import type { Entry } from "../usage/audit.ts";
import type { SubjectResolver } from "./subjects.ts";

interface Target {
  readonly label: string;
  readonly changed?: boolean;
}

type Check = Target | undefined | "unchecked";

export interface EvidenceReader {
  readonly remaining: (purpose: "read" | "save") => number;
  readonly me: { readonly person: string };
  readonly resolve: SubjectResolver;
  readonly targets: (ids: string[]) => Promise<NoteRecord[]>;
  /** Whether they are in the audience, beside whatever else decides what they see. */
  readonly reads: (audience: Audience | undefined) => boolean;
  /** Whether they may open the note and this version of it. Pass the whole record. */
  readonly canOpen: (note: NoteRecord, revision: string) => Promise<boolean>;
  /** The entries of the action log with these IDs that this person may see. */
  readonly actions: (ids: string[]) => Promise<Entry[]>;
  /** Hides contact details this surface may not show the person. */
  readonly mask: <T>(value: T) => T;
  readonly unchecked: (() => void) | undefined;
  readonly checked: Map<string, Check>;
}

const key = (link: EvidenceLink): string =>
  `${link.kind}:${link.id}:${"revision" in link ? link.revision : ""}`;

async function citedNotes({ targets, canOpen, mask }: EvidenceReader, links: EvidenceLink[]) {
  const ids = links.filter((link) => link.kind === "note").map((link) => link.id);
  const records = ids.length ? await targets([...new Set(ids)]) : [];
  const notes = new Map(records.map((note) => [note.id, note]));
  const access = new Map<string, Promise<boolean>>();
  return async (id: string, revision: string) => {
    const note = notes.get(id);
    if (!note || !publicationOf(note, revision)) {
      return undefined;
    }
    const version = note.revisions.find((each) => each.id === revision);
    if (!version) {
      return undefined;
    }
    const exact = `${id}:${revision}`;
    const opens = access.get(exact) ?? canOpen(note, revision);
    access.set(exact, opens);
    if (!(await opens)) {
      return undefined;
    }
    const { title } = titleOf(version.body, mask);
    return { label: `${title}, ${version.email}, ${version.at.slice(0, 10)}` };
  };
}

/** What was done, by whom or with whose yes, and when. Never its words. */
function actionLabel({ task, person, at, approvedBy }: Entry): string {
  const who = approvedBy === null ? person : `approved by ${approvedBy}`;
  return `${task.slice(task.indexOf(":") + 1)}, ${who}, ${at.slice(0, 10)}`;
}

async function citedActions({ actions }: EvidenceReader, links: EvidenceLink[]) {
  const ids = links.filter((link) => link.kind === "action").map((link) => link.id);
  const entries = ids.length ? await actions(ids) : [];
  return new Map(entries.map((entry) => [entry.id, { label: actionLabel(entry) }]));
}

interface Lookups {
  readonly notes: Promise<(id: string, revision: string) => Promise<Check>>;
  readonly actions: Promise<ReadonlyMap<string, Target>>;
}

async function check(
  resolve: SubjectResolver,
  { notes, actions }: Lookups,
  link: EvidenceLink,
): Promise<Check> {
  if (link.kind === "note") {
    const lookup = await notes;
    return lookup(link.id, link.revision).catch(() => "unchecked" as const);
  }
  try {
    if (link.kind === "action") {
      return (await actions).get(link.id);
    }
    const subject = await resolve({ kind: link.kind, id: link.id });
    return (
      subject && {
        label: subject.name,
        changed: link.kind === "analysis" && link.revision !== subject.revision,
      }
    );
  } catch {
    return "unchecked";
  }
}

/** One deadline for the entire evidence batch, not one per target. A slow note lookup doesn't
 * delay the start of the subject checks or discard answers that arrived before the deadline. */
async function readable(reader: EvidenceReader, links: EvidenceLink[], purpose: "read" | "save") {
  const distinct = new Map(links.map((link) => [key(link), link]));
  const pending = [...distinct.values()].filter((link) => !reader.checked.has(key(link)));
  if (!pending.length) {
    return reader.checked;
  }
  // A store failure precedes any ID-specific access checks. Never report it as a bad citation.
  const notes = citedNotes(reader, pending).catch((error: unknown) => {
    if (purpose === "save") {
      reader.unchecked?.();
      throw error instanceof CommandError ? error : unavailable();
    }
    return async () => Promise.resolve("unchecked" as const);
  });
  const actions = citedActions(reader, pending);
  actions.catch(() => undefined); // Each link to an action then counts as unchecked.
  const done = Promise.all(
    pending.map(async (link) => {
      const result = await check(reader.resolve, { notes, actions }, link);
      if (!reader.checked.has(key(link))) {
        reader.checked.set(key(link), result);
      }
    }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((finish) => {
    timer = setTimeout(finish, reader.remaining(purpose));
  });
  try {
    await Promise.race([done, deadline]);
  } finally {
    clearTimeout(timer);
  }
  for (const link of pending) {
    if (!reader.checked.has(key(link))) {
      reader.checked.set(key(link), "unchecked");
    }
  }
  if ([...reader.checked.values()].includes("unchecked")) {
    reader.unchecked?.();
  }
  return reader.checked;
}

type EvidenceOf = (revision: NoteRevision) => Pick<NoteView, "evidence" | "evidenceLabels">;

export async function evidenceFor(
  reader: EvidenceReader,
  revisions: NoteRevision[],
  labels: boolean,
): Promise<EvidenceOf> {
  const seen = await readable(
    reader,
    revisions.flatMap((each) => each.evidence ?? []),
    "read",
  );
  return (revision) => {
    const evidence: NonNullable<NoteView["evidence"]> = [];
    const evidenceLabels: string[] = [];
    for (const link of revision.evidence ?? []) {
      const target = seen.get(key(link));
      if (target === undefined || target === "unchecked") {
        continue;
      }
      evidence.push(
        link.kind === "analysis" && target.changed === true ? { ...link, changed: true } : link,
      );
      evidenceLabels.push(target.label || "name unavailable");
    }
    return evidence.length ? { evidence, ...(labels && { evidenceLabels }) } : {};
  };
}

const unavailable = () =>
  new CommandError("upstream", "Dipper can't check this note's evidence right now. Try again.");

function requireTarget(link: EvidenceLink, result: Check, pinned: boolean): boolean {
  if (result === "unchecked") {
    // A guessed note ID must not reveal whether the note exists or what it describes.
    if (link.kind === "note" && !pinned) {
      return false;
    }
    throw unavailable();
  }
  if (result?.changed === true && !pinned) {
    throw new CommandError(
      "conflict",
      "The notebook changed. Use subject.resolve to check its current revision.",
    );
  }
  return result !== undefined;
}

/** New citations must be current. A previously cited notebook keeps its exact revision even
 * when it has changed. Omit the list on revision to carry forward only links still visible. */
export async function checkedEvidence(
  reader: EvidenceReader,
  asked: NoteView["evidence"],
  previous: EvidenceLink[] = [],
): Promise<Pick<NoteRevision, "evidence">> {
  // Round-tripping a reply never persists or trusts its read-time change marker.
  const links =
    asked?.map((link) =>
      link.kind === "analysis"
        ? { kind: link.kind, id: link.id, revision: link.revision, relation: link.relation }
        : link,
    ) ?? previous;
  if (new Set(links.map(key)).size !== links.length) {
    throw invalidInput("Give each piece of evidence only once.");
  }
  const seen = await readable(reader, links, "save");
  const pinned = new Set(previous.map(key));
  const evidence = links.filter((link) =>
    requireTarget(link, seen.get(key(link)), pinned.has(key(link))),
  );
  if (asked && evidence.length !== asked.length) {
    throw new CommandError("not_found", "Evidence not found or can't be opened right now.");
  }
  return evidence.length ? { evidence } : {};
}

/** Bind approval to the title and labels, whom the note is for, the evidence IDs and status (not their names) and the
 * masked correction preview, so one given before notes had titles is asked for again. Both
 * the preview and publication reuse this complete check when rendering the returned note. */
export async function publicationEvidence(
  reader: EvidenceReader,
  version: NoteRevision,
  correction?: NoteView["corrects"],
): Promise<string> {
  await checkedEvidence(reader, version.evidence, version.evidence);
  const visible = await evidenceFor(reader, [version], false);
  const evidence = visible(version).evidence ?? [];
  const { title = null, topics = [], aliases = [] } = version.body;
  const words = { title, topics, aliases, ...deliveryOf(version.body) };
  return createHash("sha256")
    .update(canonical({ evidence, ...words, ...(correction && { correction }) }))
    .digest("hex");
}
