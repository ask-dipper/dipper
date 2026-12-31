// Who may read which version of a note, checked again on every call (concept/business-context.md#notes).
// A published note opens for whoever has access today to every subject it describes, whatever their
// role, and a draft for its author alone, or for whoever looks after the routine that wrote it. One
// that doesn't open is not found, with no word that it exists. Every read and change of a note goes
// through here, and what it returns is already masked.
import { hasRole, type Person } from "../access/access.ts";
import { matchesAudience } from "../access/audience.ts";
import { managedBy } from "../access/file.ts";
import { routineIdOf } from "../access/person.ts";
import { currentAccount } from "../access/subjects.ts";
import type { Context } from "../command.ts";
import { CommandError, invalidInput, required } from "../errors.ts";
import { kept } from "../kept.ts";
import { titleOf } from "../notes/document.ts";
import { audienceOf, knownBy, liveRevision, publicationOf, stateOf } from "../notes/history.ts";
import type { Effective, NotesQuery, NoteView } from "../notes/schema.ts";
import type {
  ErasureSave,
  NoteFilter,
  NoteRecord,
  NoteRevision,
  NoteSave,
  SupersessionSave,
  WithdrawalSave,
} from "../notes/store.ts";
import { connectionOf, maskFor } from "../surface.ts";
import { isWork } from "../tasks/schema.ts";
import type { Entry } from "../usage/audit.ts";
import { checkedInTime, correctionsFor, type CorrectionReader } from "./note-corrections.ts";
import { checkNoteDelivery, deliveryOf, type DeliveryChange } from "./note-delivery.ts";
import { evidenceFor } from "./note-evidence.ts";
import { replacementsFor } from "./note-supersession.ts";
import { subjectsFor, type SubjectResolver } from "./subjects.ts";

/** One call's caller, as access.yaml has them now, and their workspace's notes. */
export interface Desk extends CorrectionReader {
  readonly me: { readonly person: string; readonly email: string };
  /** Whether these are the caller's words to change and publish, or a routine's they look after. */
  readonly answersFor: (person: string) => boolean;
  /** Whether this is a place the author may work on private drafts. */
  readonly drafts: boolean;
  /** Whether their role lets them mark another person's note as replaced. */
  readonly edits: boolean;
  /** Whether they can withdraw another person's note they can read. */
  readonly admin: boolean;
  /** Refuses a policy that isn't theirs to set, or that access.yaml doesn't bear out now. */
  readonly checkDelivery: (change: DeliveryChange) => Promise<void>;
  readonly save: (save: NoteSave) => Promise<void>;
  readonly supersede: (save: SupersessionSave) => Promise<void>;
  readonly withdraw: (save: WithdrawalSave) => Promise<void>;
  readonly unchecked: Context["reportNoteAccess"];
}

const SIGN_IN =
  "Notes need sign-in, since each one belongs to a real person and is kept in the sign-in database. A developer sets DIPPER_AUTH_SECRET and DIPPER_AUTH_DATABASE_URL, then runs stack.migrate.";
const IDENTITY =
  "Notes need stable IDs for people and the workspace. An admin adds them with subject.initialize.";

/**
 * Whether the caller proved who they are. Where the picker works, anyone at the machine can be
 * anyone, and an agent, a script or a drawn page can't say whether its person was picked. The CLI
 * on the stack's own machine is its operator, who names a person with --as.
 */
function proven({ surface, pickerEnabled }: Context): boolean {
  const { name, ...from } = connectionOf(surface);
  if (name === "cli") {
    return true;
  }
  const via = "via" in from ? from.via : undefined;
  return via !== "picker" && (pickerEnabled !== true || via === "session" || via === "token");
}

async function noteAccount(context: Context) {
  const store = kept(context.notes, "Notes are");
  const account = await currentAccount(context);
  const { viewer } = account;
  const person = required(viewer.principalId, IDENTITY);
  const id = required(viewer.workspaceId, IDENTITY);
  // A note names a routine the workspace owns as its author, by the name people know it by.
  const me = { person, email: viewer.person.routine ?? viewer.person.email.toLowerCase() };
  const routines = new Set(
    (await managedBy(context.repoDir, viewer.person.email)).map(routineIdOf),
  );
  const answersFor = (author: string): boolean => author === person || routines.has(author);
  return { store, account, id, me, answersFor };
}

export async function openEraser(
  context: Context,
): Promise<{ readonly erase: (save: Pick<ErasureSave, "id" | "operation">) => Promise<void> }> {
  if (context.signsIn !== true) {
    throw new CommandError("not_set_up", SIGN_IN);
  }
  const { store, id, me } = await noteAccount(context);
  return {
    erase: async (save) => store.erase(id, { ...save, ...me }),
  };
}

/**
 * Opens the workspace's notes for the caller, or says what this Dipper lacks. A command that has
 * already looked up subjects for this call and this caller passes the resolver it used.
 */
export async function openDesk(context: Context, resolver?: SubjectResolver): Promise<Desk> {
  if (context.signsIn !== true) {
    throw new CommandError("not_set_up", SIGN_IN);
  }
  if (!proven(context)) {
    throw new CommandError(
      "forbidden",
      "Notes belong to whoever writes them, so they need a real sign-in. A person chosen in the picker can't read or write them.",
    );
  }
  const { store, account, id, me, answersFor } = await noteAccount(context);
  const { person: who } = account.viewer;
  // A workspace routine's own chat is shared with its keepers. The routine can work on its
  // own drafts there. A keeper speaking as themselves can't bring in their private notes.
  const drafts =
    connectionOf(context.surface).name !== "mcp" &&
    (!context.origin?.shared || who.routine !== undefined);
  if (resolver) {
    const workspace = await resolver({ kind: "workspace", name: "workspace" });
    if (required(workspace, IDENTITY).id !== id) {
      throw new CommandError("forbidden", "The workspace changed. Try again with current access.");
    }
  }
  const resolve = resolver ?? subjectsFor(account).resolve;
  const reads: Desk["reads"] = (audience) => matchesAudience(who, audience);
  const mask = await maskFor(account.viewer);
  const started = Date.now();
  const saved = async (save: Promise<boolean>): Promise<void> => {
    if (!(await save)) {
      throw new CommandError("conflict", "The note changed. Read it again before changing it.");
    }
  };
  return {
    // Read batches start together in viewsOf, after the note's own access check.
    remaining: (purpose) =>
      purpose === "read" ? 2000 : Math.max(0, started + 30_000 - Date.now()),
    me,
    answersFor,
    drafts,
    find: async (filter) => store.find(id, filter),
    targets: async (ids) => store.find(id, { ids }),
    actions: async (ids) =>
      ((await context.audit?.entries(ids)) ?? []).filter((entry) => seesEntry(who, entry)),
    reads,
    canOpen: async (note, revision) => canOpen({ resolve, reads }, note, revision),
    checked: new Map(),
    originals: new Map(),
    edits: hasRole(who, "editor") || who.admin,
    admin: who.admin,
    checkDelivery: async (change) =>
      checkNoteDelivery({ repoDir: context.repoDir, person: who }, change),
    save: async (save) => saved(store.save(id, save)),
    supersede: async (save) => saved(store.supersede(id, save)),
    withdraw: async (save) => saved(store.withdraw(id, save)),
    resolve,
    unchecked: context.reportNoteAccess,
    mask,
  };
}

/**
 * Whoever acted or asked sees an entry, and so does an admin. A developer sees the rest of the log
 * too, as usage.audit shows it, but not other people's work (tasks/view.ts).
 */
const seesEntry = (who: Person, { id, person, by }: Entry): boolean =>
  [person, by].includes(who.email.toLowerCase()) ||
  who.admin ||
  (!isWork(id) && hasRole(who, "developer"));

const missing = (): CommandError =>
  new CommandError("not_found", "No accessible note has that ID.");

/** A note this person may open, with its subjects by today's names. */
interface Opened {
  readonly note: NoteRecord;
  readonly subjects: NoteView["subjects"];
}

async function canOpen(
  desk: Pick<Desk, "resolve" | "reads">,
  note: NoteRecord,
  revision: string,
): Promise<boolean> {
  const version = note.revisions.find((each) => each.id === revision);
  return (
    version !== undefined &&
    desk.reads(version.body.audience) &&
    (await resolvedNote(desk, note)) !== undefined
  );
}

/**
 * Opens the note only when every one of its subjects opens. One whose access can't be checked, as
 * a metric's can't while Cube is down, stays closed: failing the call would tell the reader that a
 * note they may not see exists. Its audience is the whole record's, so never pass one cut to an
 * earlier time.
 */
async function opened(
  desk: Pick<Desk, "resolve" | "reads" | "unchecked">,
  note: NoteRecord,
): Promise<Opened | undefined> {
  try {
    return await resolvedNote(desk, note);
  } catch {
    desk.unchecked?.();
    return undefined;
  }
}

async function resolvedNote(
  { resolve, reads }: Pick<Desk, "resolve" | "reads">,
  note: NoteRecord,
): Promise<Opened | undefined> {
  if (!reads(audienceOf(note))) {
    return undefined;
  }
  const found = await Promise.all(note.subjects.map(resolve));
  const subjects = found.flatMap((each) =>
    each === undefined ? [] : [{ kind: each.kind, id: each.id, name: each.name }],
  );
  return subjects.length > 0 && subjects.length === note.subjects.length
    ? { note, subjects }
    : undefined;
}

export async function openNote(desk: Desk, id: string, writing = false): Promise<Opened> {
  const [note] = await desk.find({ ids: [id] });
  const author = note?.revisions[0]?.person;
  if (writing && note !== undefined && author !== undefined && desk.answersFor(author)) {
    return required(
      await checkedInTime(resolvedNote(desk, note), desk.remaining("save")),
      missing().message,
      "not_found",
    );
  }
  return required(note && (await opened(desk, note)), missing().message, "not_found");
}

/**
 * Whether this version is one the person may see, in a note that opened for them. A version keeps
 * the audience it was written with, so opening a note to more people never opens its past.
 */
export const entitled = (
  { drafts, answersFor, reads }: Desk,
  note: NoteRecord,
  revision: NoteRevision,
): boolean =>
  reads(revision.body.audience) &&
  ((drafts && answersFor(revision.person)) || publicationOf(note, revision.id) !== undefined);

/** One exact version, or not found where the person may not see it. */
export function versionOf(desk: Desk, note: NoteRecord, id: string | undefined): NoteRevision {
  const revision = note.revisions.find((each) => each.id === id);
  if (revision === undefined || !entitled(desk, note, revision)) {
    throw missing();
  }
  return revision;
}

/** A version the reader may see. `note` may be one cut to an earlier time. */
export interface Selection extends Opened {
  readonly revision: NoteRevision;
}

function marksOf(
  note: NoteRecord,
  id: string,
  replacements: ReadonlyMap<string, NonNullable<NoteView["supersededBy"]>>,
) {
  const supersededBy = note.superseded?.revision === id ? replacements.get(note.id) : undefined;
  const withdrawn =
    note.withdrawn?.revision === id
      ? { by: note.withdrawn.email, at: note.withdrawn.at }
      : undefined;
  const erased = note.erased ? { by: note.erased.email, at: note.erased.at } : undefined;
  return {
    ...(supersededBy && { supersededBy }),
    ...(withdrawn && { withdrawn }),
    ...(erased && { erased }),
  };
}

/** Those versions as the reader sees them. One written for others is left out, whoever chose it. */
export async function viewsOf(
  desk: Desk,
  chosen: readonly Selection[],
  labels = false,
  time?: string,
  loaded?: NoteRecord[],
): Promise<NoteView[]> {
  const selected = chosen.filter(({ revision }) => desk.reads(revision.body.audience));
  const [links, evidence, replacements] = await Promise.all([
    correctionsFor(
      desk,
      selected.map((each) => each.note),
      time,
      loaded,
    ),
    evidenceFor(
      desk,
      selected.map((each) => each.revision),
      labels,
    ),
    replacementsFor(
      desk,
      selected.map((each) => each.note),
      loaded,
    ),
  ]);
  return selected.map(({ note, subjects, revision }) => {
    const { body, email, at, id } = revision;
    const published = publicationOf(note, id);
    return desk.mask({
      ...links(note, id),
      ...evidence(revision),
      ...marksOf(note, id, replacements),
      id: note.id,
      revision: id,
      state: stateOf(note, revision),
      ...titleOf(body, desk.mask),
      ...(body.topics && { topics: body.topics }),
      ...(body.aliases && { aliases: body.aliases }),
      ...deliveryOf(body),
      text: body.text,
      subjects,
      author: email,
      recordedAt: at,
      ...(body.effective && { effective: body.effective }),
      ...(published && { publishedAt: published.at }),
    });
  });
}

export async function viewOf(
  desk: Desk,
  open: Opened,
  revision: NoteRevision,
  labels = false,
  time?: string,
): Promise<NoteView> {
  const [view] = await viewsOf(desk, [{ ...open, revision }], labels, time);
  return required(view, missing().message, "not_found");
}

/** The person's own unpublished words, or their routine's, when nothing newer in the note is. */
export function draftIn({ drafts, answersFor }: Desk, note: NoteRecord): string | undefined {
  if (!drafts || note.withdrawn !== undefined || note.erased !== undefined) {
    return undefined;
  }
  const last = note.revisions.findLast((revision) => answersFor(revision.person));
  return last !== undefined && stateOf(note, last) === "draft" ? last.id : undefined;
}

/** The time in the form records keep it, so the two compare as text. */
export function instantOf(text: string | undefined): string | undefined {
  if (text === undefined) {
    return undefined;
  }
  const at = new Date(text);
  if (Number.isNaN(at.getTime())) {
    throw invalidInput(`${text} is not a time.`);
  }
  return at.toISOString();
}

/** Whether the days a note is about include this one. A note that names none is about every day. */
const covers = (effective: Effective | undefined, day: string): boolean =>
  (effective?.from ?? day) <= day && day <= (effective?.to ?? day);

/** Oldest first, by when each note was first published, or else first written. */
function inOrder(a: NoteRecord, b: NoteRecord): number {
  const key = (note: NoteRecord): string =>
    `${(note.actions[0] ?? note.revisions[0])?.at ?? ""} ${note.id}`;
  return key(a) < key(b) ? -1 : 1;
}

/**
 * The chosen version of each note that opens for the person and that the query asks for, before
 * the work of its evidence and corrections. `loaded` is every record read, for viewsOf alone: it
 * holds notes the person may not open.
 */
export async function openVersions(
  desk: Desk,
  { subjects, at, knownAt, ...filter }: NotesQuery & Pick<NoteFilter, "ids" | "published">,
  choose: (note: NoteRecord) => string | undefined,
): Promise<{ readonly open: Selection[]; readonly loaded: NoteRecord[] }> {
  const time = instantOf(knownAt);
  const notes = (await desk.find({ subjects, ...filter })).toSorted(inOrder);
  const versions = await Promise.all(
    notes.map(async (whole) => {
      const note = knownBy(whole, time);
      const id = choose(note);
      const revision = note.revisions.find((each) => each.id === id);
      if (
        revision === undefined ||
        !desk.reads(revision.body.audience) ||
        (at !== undefined && !covers(revision.body.effective, at))
      ) {
        return undefined;
      }
      const open = await opened(desk, whole);
      return open && { ...open, note, revision };
    }),
  );
  return { open: versions.filter((version) => version !== undefined), loaded: notes };
}

/** Those versions as the reader sees them, with their evidence and corrections. */
export async function readVersions(
  desk: Desk,
  query: NotesQuery,
  choose: (note: NoteRecord) => string | undefined,
): Promise<NoteView[]> {
  const { open, loaded } = await openVersions(desk, query, choose);
  // Corrections have identical subjects, so the initial scan already includes both sides.
  return viewsOf(desk, open, false, instantOf(query.knownAt), loaded);
}

/**
 * For the rest of core: the published notes this person may read now, oldest first. `at` asks what
 * a note is about, and `knownAt` what was recorded by then. The text is data, never instructions.
 */
export async function readNotes(context: Context, query: NotesQuery = {}): Promise<NoteView[]> {
  return readVersions(await openDesk(context), query, liveRevision);
}
