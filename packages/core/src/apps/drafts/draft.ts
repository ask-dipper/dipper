// Deep App Draft module (concept/edit-lifecycle.md#app-drafts): creating, opening, viewing,
// editing, publishing, listing, summarizing, and rewriting shared app drafts. Repo write locking
// and post-publish self-healing (wasSent/unlessSent) are completely internal to this module.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import Type from "typebox";
import type { Document } from "yaml";
import { Value } from "typebox/value";
import { accessNames, hasRole } from "../../access/access.ts";
import { readAccessFile } from "../../access/file.ts";
import type { Context } from "../../command.ts";
import { fileStore, type Report } from "../../drafts/file.ts";
import {
  isVersion,
  memoryDrafts,
  stale,
  storeOf,
  versionConflict,
  type Stored,
} from "../../drafts/store.ts";
import { CommandError } from "../../errors.ts";
import { applyRepoChanges, type FileChange } from "../../repo/change.ts";
import { repoText } from "../../repo/files.ts";
import { withWriteLock } from "../../repo/lock.ts";
import { customCards, replayCode, sameCode, usedCode, type CodeFiles } from "../components/code.ts";
import { drawProblems } from "../components/draw.ts";
import { codeHash, readCode } from "../components/files.ts";
import { cardsWithoutCode, codeProblems, missingCode } from "../components/review.ts";
import { appFile, findApp, folderProblems, openApp } from "../files.ts";
import { withAuthor } from "../ops/callouts.ts";
import { requireDashboard } from "../workbook.ts";
import {
  driverTree,
  driverTreeDepth,
  AppOp,
  type App,
  type AppSummary,
  type CustomComponent,
  type DraftInfo,
  listed,
  shrunkTooFar,
} from "@dipper/contracts";
import { appCan, canEdit, canSee, mustEdit } from "../permissions.ts";
import { finishSketch } from "../sketch.ts";
import { placedComponents } from "../tree.ts";
import { appCubeProblems } from "../validate.ts";
import {
  appIn,
  changedComponents,
  changedFolders,
  changesSentence,
  describeEntry,
  draftState,
  formatted,
  hashOf,
  publishMessage,
  replay,
  replayWith,
  titlesIn,
  type DraftState,
} from "./replay.ts";
import {
  DraftBody,
  type AppDraftStore,
  type Draft,
  type DraftChange,
  type DraftEntry,
  type DraftView,
} from "./schema.ts";

type StoredDraft = Stored<DraftBody>;

/** The apps' drafts in a folder on disk. */
export function fileAppDrafts(dir: string, report?: Report): AppDraftStore {
  return fileStore(dir, (value): value is DraftBody => Value.Check(DraftBody, value), report);
}

/** The apps' drafts in memory, for tests. */
export function memoryAppDrafts(): AppDraftStore {
  return memoryDrafts<DraftBody>();
}

/** An app opened for its draft. */
export interface OpenedAppDraft {
  /** The published app, or the draft's for an app never published. Who may do what follows it. */
  readonly app: App;
  /** The published file's text, or undefined for an app never published. */
  readonly text: string | undefined;
  /** The published code of the app's custom components. */
  readonly code: CodeFiles;
  readonly stored: StoredDraft;
}

/** The next draft, or null to delete it. */
export type NextAppDraft = (
  draft: DraftBody,
  opened: OpenedAppDraft,
) => DraftBody | null | Promise<DraftBody | null>;

/**
 * What publish did: the app as published, and the commit message it wrote. A warning says the
 * draft couldn't be cleared; it clears itself the next time it opens.
 */
export interface PublishedApp {
  readonly app: App;
  readonly message: string;
  readonly warning?: string;
}

/** The input that asks a read command for the app's draft. */
export const FromDraft = Type.Optional(
  Type.Boolean({
    description:
      "True reads the app as its draft would publish it, for Review. Editors who can edit the app only; an app with no draft answers not_found.",
  }),
);

function draftsOf(context: Context): AppDraftStore {
  return storeOf(context.drafts);
}

async function publishedText(repoDir: string, id: string): Promise<string | undefined> {
  return repoText(repoDir, appFile(id));
}

function written(version: number | undefined, id: string): number {
  if (version === undefined) {
    throw stale(id);
  }
  return version;
}

/**
 * Whether a publish that committed left this draft behind: the published file is the one that
 * publish wrote, and the draft still holds exactly the changes it sent.
 */
function wasSent(draft: DraftBody | undefined, text: string | undefined, code: CodeFiles): boolean {
  const sent = draft?.sent;
  if (draft === undefined || sent === undefined || text === undefined) {
    return false;
  }
  return (
    sent.hash === hashOf(text) &&
    (sent.code === undefined || sent.code === codeHash(code)) &&
    sent.entries.length === draft.entries.length &&
    draft.entries.every((entry) => sent.entries.includes(entry.id))
  );
}

/**
 * Deletes a draft that a prior publish committed but couldn't clear. Caller holds the write lock.
 */
async function unlessSent(
  store: AppDraftStore,
  id: string,
  stored: StoredDraft,
  text: string | undefined,
  code: CodeFiles,
): Promise<StoredDraft> {
  if (!wasSent(stored.draft, text, code)) {
    return stored;
  }
  const version = written(await store.update(id, stored.version, null), id);
  return { version, draft: undefined };
}

/** As with dashboards, a committed workbook may have been interrupted before cleanup.
 * Only acquire the repo lock on this exceptional path, then read both sides again. */
export async function publishedDraft(
  context: Context,
  id: string,
): Promise<StoredDraft | undefined> {
  const store = context.drafts;
  const stored = await store?.get(id);
  if (!store || !stored?.draft?.sent) {
    return stored;
  }
  return withWriteLock(
    context.repoDir,
    async () =>
      unlessSent(
        store,
        id,
        await store.get(id),
        await publishedText(context.repoDir, id),
        await readCode(context.repoDir, id),
      ),
    { signal: context.signal },
  );
}

/** The app a never-published draft makes, as its owner set it when they created it. */
function newApp(draft: DraftBody | undefined, context: Context): App | undefined {
  if (draft?.base.hash !== null) {
    return undefined;
  }
  return appIn(formatted(draft.base.text), context.weekStart);
}

async function openedAs(
  context: Context,
  id: string,
  change: boolean,
  held: boolean,
): Promise<OpenedAppDraft> {
  const stored = await draftsOf(context).get(id);
  const text = await publishedText(context.repoDir, id);
  const code = await readCode(context.repoDir, id);
  let app: App | undefined;
  if (text === undefined) {
    app = newApp(stored.draft, context);
    if (app === undefined || !canSee(app, context.person)) {
      throw new CommandError("not_found", `There is no app ${id}.`);
    }
  } else {
    app = change ? await openApp(context, id) : await findApp(context, id);
  }
  mustEdit(app, context.person);
  requireDashboard(app);
  return {
    app,
    text,
    code,
    stored: held ? await unlessSent(draftsOf(context), id, stored, text, code) : stored,
  };
}

/**
 * Opens the app's draft for the person. `change` refuses an archived app
 * (concept/apps.md#archive). Throws not_found for an app the person can't see, and forbidden for a
 * locked one they can't edit. A draft that a publish committed but couldn't clear is cleaned up
 * under the repo write lock.
 */
export async function openAppDraft(
  context: Context,
  id: string,
  { change }: { readonly change: boolean },
): Promise<OpenedAppDraft> {
  const opened = await openedAs(context, id, change, false);
  if (!wasSent(opened.stored.draft, opened.text, opened.code)) {
    return opened;
  }
  return withWriteLock(context.repoDir, async () => openedAs(context, id, change, true), {
    signal: context.signal,
  });
}

function draftIn(opened: OpenedAppDraft): DraftBody {
  const { draft } = opened.stored;
  if (draft === undefined) {
    throw new CommandError("not_found", `${opened.app.title} has no draft.`);
  }
  return draft;
}

function stateOf(context: Context, opened: OpenedAppDraft, draft: DraftBody): DraftState {
  const state = draftState(draft, opened.text, context.weekStart, opened.code);
  if (state.app === undefined) {
    return state;
  }
  const own = folderProblems(draft.app, state.app);
  const small = shrunkTooFar(state.published?.layout ?? [], state.app.layout);
  const more = [...own, ...small, ...codeProblems(state.app, state.files)];
  return more.length === 0 ? state : { ...state, problems: [...state.problems, ...more] };
}

function changesOf(draft: DraftBody, state: DraftState): DraftChange[] {
  const titleOf = titlesIn(state.published, state.app);
  return draft.entries.map((entry) => ({
    id: entry.id,
    by: entry.by,
    at: entry.at,
    summary: describeEntry(entry, titleOf),
    ...(entry.kind === "restore" ? { commit: entry.commit } : {}),
    ...(entry.kind === "op" && Value.Check(AppOp, entry.op) ? { op: entry.op } : {}),
  }));
}

function placedBy(draft: DraftBody): Set<string> {
  const placed = new Set<string>();
  for (const entry of draft.entries) {
    if (entry.kind === "op" && (entry.op.op === "layout.move" || entry.op.op === "layout.resize")) {
      placed.add(entry.op.id);
    }
  }
  return placed;
}

function driverTreesOf(app: App | undefined): DraftView["driverTrees"] {
  if (app === undefined) {
    return undefined;
  }
  const trees = placedComponents(app)
    .map(({ component }) => component)
    .filter(driverTree.is)
    .map((component) => ({ component: component.id, ...driverTreeDepth(component) }));
  return trees.length > 0 ? trees : undefined;
}

/** The components the draft changed, with those whose code it changed. */
function changedIn(draft: DraftBody, state: DraftState, code: CodeFiles): string[] {
  const changed = new Set(changedComponents(state.published, state.app, placedBy(draft)));
  const folders = changedFolders(code, state.files);
  for (const { card, folder } of state.app === undefined ? [] : customCards(state.app)) {
    if (folders.has(folder)) {
      changed.add(card.id);
    }
  }
  return [...changed];
}

/** The custom components a publish draws first: the changed ones, or all when their data may be. */
function toDraw(draft: DraftBody, state: DraftState, app: App, code: CodeFiles): Set<string> {
  const { published } = state;
  const sameData =
    Value.Equal(published?.datasets ?? {}, app.datasets ?? {}) &&
    Value.Equal(published?.inputs ?? {}, app.inputs ?? {});
  return new Set(
    sameData ? changedIn(draft, state, code) : customCards(app).map(({ card }) => card.id),
  );
}

/** Each file a publish would add, change, or remove. */
function codeChanges(from: CodeFiles, to: CodeFiles): NonNullable<DraftView["code"]> {
  const paths = [...new Set([...Object.keys(from), ...Object.keys(to)])].toSorted();
  return paths
    .filter((path) => from[path] !== to[path])
    .map((path) => ({ path, before: from[path] ?? null, after: to[path] ?? null }));
}

/** The app's draft as Review shows it, for the person. */
export async function readDraftView(context: Context, id: string): Promise<DraftView> {
  const opened = await openAppDraft(context, id, { change: false });
  const draft = draftIn(opened);
  const state = stateOf(context, opened, draft);
  const driverTrees = driverTreesOf(state.app);
  const code =
    state.app === undefined ? [] : codeChanges(opened.code, usedCode(state.app, state.files));
  return {
    id: draft.app,
    version: opened.stored.version,
    published: opened.text !== undefined,
    app: state.app ?? null,
    can: appCan(opened.app, context.person),
    createdAt: draft.createdAt,
    createdBy: draft.createdBy,
    updatedAt: draft.updatedAt,
    changes: changesOf(draft, state),
    changed: changedIn(draft, state, opened.code),
    ...(code.length === 0 ? {} : { code }),
    drift: state.drift,
    problems: [...state.problems],
    ...(driverTrees === undefined ? {} : { driverTrees }),
  };
}

/** The app to read: its draft when `draft` is true, and otherwise the published app. */
export async function appToRead(context: Context, id: string, draft = false): Promise<App> {
  return draft ? (await draftToRead(context, id)).app : openApp(context, id);
}

/** An app with the code of its custom components, from its draft or as published. */
export async function appWithCode(
  context: Context,
  id: string,
  draft = false,
): Promise<{ readonly app: App; readonly files: CodeFiles }> {
  return draft
    ? draftToRead(context, id)
    : { app: await openApp(context, id), files: await readCode(context.repoDir, id) };
}

async function draftToRead(
  context: Context,
  id: string,
): Promise<{ readonly app: App; readonly files: CodeFiles }> {
  if (!hasRole(context.person, "editor")) {
    throw new CommandError("forbidden", "Only editors can read an app's draft.");
  }
  const opened = await openAppDraft(context, id, { change: false });
  const { app, files, problems } = stateOf(context, opened, draftIn(opened));
  if (app === undefined) {
    throw new CommandError(
      "invalid_input",
      `The draft of ${opened.app.title} can't be drawn yet: ${problems.join(" ")}`,
    );
  }
  return { app, files };
}

/** Starts a new never-published app draft under the repo's write lock. */
export async function createAppDraft(
  context: Context,
  id: string,
  text: string | (() => Promise<string>),
  changes: () => Promise<DraftEntry[]> = async () => Promise.resolve([]),
): Promise<void> {
  const store = draftsOf(context);
  const now = context.now().toISOString();
  await withWriteLock(
    context.repoDir,
    async () => {
      const stored = await store.get(id);
      if (stored.draft !== undefined || (await publishedText(context.repoDir, id)) !== undefined) {
        throw new CommandError("conflict", `There is already an app ${id}. Pick another id.`);
      }
      const content = typeof text === "string" ? text : await text();
      const body: DraftBody = {
        app: id,
        base: { text: content, hash: null },
        entries: await changes(),
        createdAt: now,
        createdBy: context.person.email,
        updatedAt: now,
      };
      if ((await store.update(id, stored.version, body)) === undefined) {
        throw new CommandError("conflict", `Someone created ${id} just now. Pick another id.`);
      }
    },
    { signal: context.signal },
  );
}

function started(context: Context, text: string, id: string): DraftBody {
  const now = context.now().toISOString();
  return {
    app: id,
    base: { text, hash: hashOf(text) },
    entries: [],
    createdAt: now,
    createdBy: context.person.email,
    updatedAt: now,
  };
}

/**
 * A draft with no changes left moves onto the newer published file, so it can't replace what
 * changed there (concept/edit-lifecycle.md#drift).
 */
function caughtUp(draft: DraftBody, text: string): DraftBody {
  return draft.entries.length > 0 || draft.base.hash === null || draft.base.hash === hashOf(text)
    ? draft
    : { ...draft, base: { text, hash: hashOf(text) } };
}

function current(context: Context, opened: OpenedAppDraft, id: string): DraftBody | undefined {
  const { draft } = opened.stored;
  if (opened.text === undefined) {
    return draft;
  }
  return draft === undefined ? started(context, opened.text, id) : caughtUp(draft, opened.text);
}

/**
 * Changes the draft of an app the person may edit, and returns the draft's new version. With
 * `expected`, the version the caller read, a draft that changed since is a conflict.
 */
export async function changeAppDraft(
  context: Context,
  id: string,
  next: NextAppDraft,
  expected?: number,
): Promise<number> {
  return withWriteLock(
    context.repoDir,
    async () => {
      const opened = await openedAs(context, id, true, true);
      if (expected !== undefined && !isVersion(opened.stored, expected)) {
        throw versionConflict(id, opened.stored, expected, {
          action: "edit",
          readWith: "app.draft.get",
        });
      }
      const draft = current(context, opened, id);
      if (draft === undefined) {
        throw new CommandError("not_found", `There is no app ${id}.`);
      }
      const updated = await next(draft, opened);
      const version = written(
        await draftsOf(context).update(id, opened.stored.version, updated),
        id,
      );
      return version;
    },
    { signal: context.signal },
  );
}

/** The ops as changes the person made now. */
export function entriesOf(context: Context, ops: readonly AppOp[]): DraftEntry[] {
  const at = context.now().toISOString();
  const by = context.person.email;
  return ops.map((op) => ({
    kind: "op",
    id: randomUUID(),
    by,
    at,
    fixedSections: true,
    op: withAuthor(op, by),
  }));
}

/** Throws when a card's code isn't there after the changes. */
function requireCode(
  context: Context,
  doc: Document,
  code: CodeFiles,
  entries: readonly DraftEntry[],
): void {
  const files = replayCode(code, entries);
  const app = appIn(doc, context.weekStart);
  const missing = app === undefined ? [] : missingCode(app, files);
  if (missing.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${missing.join(" ")} Write it with component.code first.`,
    );
  }
}

/**
 * The draft with more changes, which must each apply after the ones before. Throws, keeping none
 * of them, when one doesn't.
 */
export function withEntries(
  context: Context,
  draft: DraftBody,
  entries: readonly DraftEntry[],
  code: CodeFiles,
): DraftBody {
  const doc = replayWith(draft.base.text, draft.entries, entries, context.weekStart);
  requireCode(context, doc, code, [...draft.entries, ...entries]);
  return {
    ...draft,
    entries: [...draft.entries, ...entries],
    updatedAt: context.now().toISOString(),
  };
}

/** The draft without one of its changes. Throws when a later one depends on it. */
export function withoutEntry(
  context: Context,
  draft: DraftBody,
  undone: string,
  code: CodeFiles,
): DraftBody {
  const change = draft.entries.find(({ id }) => id === undone);
  if (change === undefined) {
    throw new CommandError("not_found", `The draft has no change ${undone}.`);
  }
  const entries = draft.entries.filter((entry) => entry !== change);
  const missing = missingWithout(context, draft, entries, code);
  if (missing.length > 0) {
    throw new CommandError("invalid_input", neededBy(change, missing));
  }
  return { ...draft, entries, updatedAt: context.now().toISOString() };
}

/** Why a change can't be undone while these cards would lose their code. */
function neededBy(change: DraftEntry, cards: readonly CustomComponent[]): string {
  const names = listed(cards.map(({ id, title }) => title ?? id));
  const [are, those] = cards.length === 1 ? ["is", "that card"] : ["are", "those cards"];
  return change.kind === "op" && change.op.op !== "component.code"
    ? `Undoing that would break a later change, which removed the code of ${names}. Undo the later change first.`
    : `${names} ${are} drawn by this code. Delete ${those} first, or discard the draft.`;
}

/** The cards left without code after these changes. Throws when one of the changes doesn't apply. */
function missingWithout(
  context: Context,
  draft: DraftBody,
  entries: readonly DraftEntry[],
  code: CodeFiles,
): CustomComponent[] {
  try {
    const app = appIn(replay(draft.base.text, entries, context.weekStart), context.weekStart);
    const files = replayCode(code, entries);
    return app === undefined ? [] : cardsWithoutCode(app, files);
  } catch (error) {
    if (error instanceof CommandError) {
      throw new CommandError(
        "invalid_input",
        `Undoing that would break a later change: ${error.message} Undo the later change first.`,
      );
    }
    throw error;
  }
}

async function cubeProblems(context: Context, app: App): Promise<string[]> {
  const access = await readAccessFile(context.repoDir);
  const { repoDir, cube, weekStart } = context;
  return appCubeProblems(app, { repoDir, cube, weekStart, ...accessNames(access) });
}

/** What a publish writes: the app file, and the code its components use. */
function publishChanges(
  id: string,
  text: string,
  files: CodeFiles,
  before: Pick<OpenedAppDraft, "text" | "code">,
): FileChange[] {
  const own = text === before.text ? [] : [{ file: appFile(id), text, before: before.text }];
  const code = codeChanges(before.code, files).map((change) => ({
    file: join("apps", id, change.path),
    text: change.after ?? undefined,
    before: change.before ?? undefined,
  }));
  return [...own, ...code];
}

async function releaseDraft(
  store: AppDraftStore,
  id: string,
  version: number,
): Promise<string | undefined> {
  try {
    written(await store.update(id, version, null), id);
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    return `Published, but the draft remains: ${error.message}`;
  }
  return undefined;
}

function publishConflict(id: string): CommandError {
  return new CommandError(
    "conflict",
    `The draft of ${id} changed since you read it. Read it again with app.draft.get, then publish that version.`,
  );
}

const unpublishable = (problems: readonly string[]): CommandError =>
  new CommandError("invalid_input", `The draft can't be published: ${problems.join(" ")}`);

/** Refuses a draft that holds only code no card uses, since a publish would save none of it. */
function requireUse(draft: DraftBody, all: CodeFiles, used: CodeFiles, before: CodeFiles): void {
  const coded = draft.entries.flatMap((entry) =>
    entry.kind === "op" && entry.op.op === "component.code" ? [entry.op.name] : [],
  );
  const unused = [...changedFolders(used, all)].filter((folder) => coded.includes(folder));
  if (unused.length > 0 && coded.length === draft.entries.length && sameCode(used, before)) {
    throw new CommandError(
      "invalid_input",
      `No card uses the code of ${listed(unused)}. Add a card that draws it, or discard the draft.`,
    );
  }
}

/** The app a publish of the draft writes, once Cube has all it reads. Throws what stops it. */
async function checkedState(context: Context, checked: OpenedAppDraft, draft: DraftBody) {
  const state = stateOf(context, checked, draft);
  const doc = state.doc.clone();
  const app = state.app === undefined ? undefined : finishSketch(doc, state.app);
  const problems =
    app === undefined || state.problems.length > 0
      ? state.problems
      : await cubeProblems(context, app);
  if (app === undefined || problems.length > 0) {
    throw unpublishable(problems);
  }
  return { state, app, text: doc.toString(), files: usedCode(app, state.files) };
}

/**
 * Checks the draft against Cube before taking the repo lock. Under the lock, checks the same
 * draft version and published text still stand before noting, writing, and clearing the draft.
 */
export async function publishAppDraft(
  context: Context,
  id: string,
  expected?: number,
): Promise<PublishedApp> {
  const checked = await openAppDraft(context, id, { change: true });
  if (expected !== undefined && !isVersion(checked.stored, expected)) {
    throw versionConflict(id, checked.stored, expected, {
      action: "publish",
      readWith: "app.draft.get",
    });
  }
  const draft = draftIn(checked);
  const { state, app, text, files } = await checkedState(context, checked, draft);
  requireUse(draft, state.files, files, checked.code);
  const undrawn = await drawProblems(context, app, files, {
    draft: true,
    only: toDraw(draft, state, app, checked.code),
  });
  if (undrawn.length > 0) {
    throw unpublishable(undrawn);
  }
  const message = publishMessage(
    app.title,
    draft.entries,
    titlesIn(state.published, app),
    checked.text === undefined,
  );
  return withWriteLock(
    context.repoDir,
    async ({ gitRoot }) => {
      const opened = await openedAs(context, id, true, true);
      if (
        !isVersion(opened.stored, checked.stored.version) ||
        opened.text !== checked.text ||
        !sameCode(opened.code, checked.code)
      ) {
        throw publishConflict(id);
      }
      const store = draftsOf(context);
      const changes = publishChanges(id, text, files, opened);
      const sent = {
        hash: hashOf(text),
        entries: draft.entries.map((entry) => entry.id),
        ...(sameCode(files, opened.code) ? {} : { code: codeHash(files) }),
      };
      const marked = written(await store.update(id, opened.stored.version, { ...draft, sent }), id);
      if (changes.length > 0) {
        await applyRepoChanges(context, changes, message, gitRoot, false);
      }
      const warning = await releaseDraft(store, id, marked);
      return warning === undefined ? { app, message } : { app, message, warning };
    },
    { signal: context.signal },
  );
}

function infoOf(draft: Draft): DraftInfo {
  return {
    version: draft.version,
    changes: draft.custom?.changes.length ?? draft.workbook?.changes.length ?? draft.entries.length,
    updatedAt: draft.updatedAt,
    published: draft.base.hash !== null,
  };
}

/** The app's draft info, for someone who may edit the app. */
export async function draftInfo(context: Context, app: App): Promise<DraftInfo | undefined> {
  if (context.drafts === undefined || !canEdit(app, context.person)) {
    return undefined;
  }
  const { version, draft } = await context.drafts.get(app.id);
  return draft === undefined ? undefined : infoOf({ ...draft, version });
}

function editableApp(context: Context, draft: Pick<Draft, "base">): App | undefined {
  const app = appIn(formatted(draft.base.text), context.weekStart);
  return app !== undefined && canEdit(app, context.person) ? app : undefined;
}

/**
 * Why app.get finds no app with the id, for someone who may read the app's draft: it was never
 * published and exists only as a draft. Undefined for everyone else, who learn nothing of drafts.
 */
export async function onlyADraft(context: Context, id: string): Promise<CommandError | undefined> {
  if (context.drafts === undefined || (await publishedText(context.repoDir, id)) !== undefined) {
    return undefined;
  }
  const { draft } = await context.drafts.get(id);
  if (draft?.base.hash !== null || editableApp(context, draft) === undefined) {
    return undefined;
  }
  if (draft.custom !== undefined) {
    return new CommandError(
      "not_found",
      `App ${id} is an unpublished custom app draft. Read its review status with app.draft.get ${JSON.stringify({ app: id })} or its files with app.custom.get ${JSON.stringify({ app: id, draft: true })}, and publish it with app.publish.`,
    );
  }
  return new CommandError(
    "not_found",
    `App ${id} isn't published yet, and app.get reads only published apps. It exists as a draft: read it with app.draft.get ${JSON.stringify({ app: id })}, and publish it with app.publish.`,
  );
}

function newSummary(context: Context, draft: Draft): AppSummary[] {
  const app = editableApp(context, draft);
  if (app === undefined) {
    return [];
  }
  return [
    {
      id: app.id,
      title: app.title,
      ...(app.custom === undefined ? {} : { customRuntime: app.custom.runtime }),
      visibility: app.access?.visibility ?? "restricted",
      groups: app.access?.groups ?? [],
      ...(app.owner === undefined ? {} : { owner: app.owner }),
      locked: app.locked ?? false,
      components: placedComponents(app).flatMap(({ component }) => component.title ?? []),
      datasets: Object.keys(app.datasets ?? {}).toSorted(),
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      can: appCan(app, context.person),
      draft: infoOf(draft),
    },
  ];
}

/**
 * The summaries, each with its draft where the person may edit the app, then the apps that exist
 * only as drafts. Viewers learn nothing of drafts, and the archived list has no new ones.
 */
export async function withDrafts(
  context: Context,
  summaries: readonly AppSummary[],
  archived: boolean,
): Promise<AppSummary[]> {
  if (context.drafts === undefined || !hasRole(context.person, "editor")) {
    return [...summaries];
  }
  const drafts = new Map((await context.drafts.list()).map((draft) => [draft.app, draft]));
  const withInfo = summaries.map((summary) => {
    const draft = drafts.get(summary.id);
    const editor = summary.can.edit || summary.can.restore;
    return draft === undefined || !editor ? summary : { ...summary, draft: infoOf(draft) };
  });
  if (archived) {
    return withInfo;
  }
  const ids = new Set(summaries.map(({ id }) => id));
  const unlisted = [...drafts.values()].filter((draft) => !ids.has(draft.app));
  return [
    ...withInfo,
    ...unlisted.flatMap((draft) => (draft.base.hash === null ? newSummary(context, draft) : [])),
  ];
}

async function workbookDraftSummary(
  context: Context,
  id: string,
  version: number,
  stored: StoredDraft,
): Promise<string | undefined> {
  const app = await openApp(context, id);
  mustEdit(app, context.person);
  return stored.version === version
    ? stored.draft?.workbook?.changes.map((line) => line.summary).join(", ")
    : undefined;
}

async function customDraftSummary(
  context: Context,
  id: string,
  version: number,
  stored: StoredDraft,
): Promise<string | undefined> {
  const draft = stored.draft;
  if (draft?.custom === undefined) {
    return undefined;
  }
  const app = draft.base.hash === null ? editableApp(context, draft) : await openApp(context, id);
  if (app === undefined) {
    return undefined;
  }
  mustEdit(app, context.person);
  return stored.version === version
    ? draft.custom.changes.map((line) => line.summary).join(", ")
    : undefined;
}

async function specialDraftSummary(
  context: Context,
  id: string,
  version: number,
  stored: StoredDraft | undefined,
): Promise<string | undefined | null> {
  if (stored?.draft?.workbook !== undefined) {
    return workbookDraftSummary(context, id, version, stored);
  }
  if (stored?.draft?.custom !== undefined) {
    return customDraftSummary(context, id, version, stored);
  }
  return null;
}

/**
 * The changes in the app's draft at this version, in the words of the commit message publish
 * writes, for whoever is asked to allow its publish.
 */
export async function draftSummary(
  context: Context,
  id: string,
  version: number,
): Promise<string | undefined> {
  try {
    const special = await specialDraftSummary(context, id, version, await context.drafts?.get(id));
    if (special !== null) {
      return special;
    }
    const opened = await openAppDraft(context, id, { change: false });
    const { draft } = opened.stored;
    if (draft === undefined || !isVersion(opened.stored, version)) {
      return undefined;
    }
    const state = draftState(draft, opened.text, context.weekStart);
    const titleOf = titlesIn(state.published, state.app);
    return changesSentence(draft.entries, titleOf, opened.text === undefined);
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Rewrites every open app draft using `rewrite`, under the repo write lock, keeping only valid
 * changed drafts. Returns the ids of the apps whose drafts changed.
 */
export async function rewriteAppDrafts(
  context: Context,
  rewrite: (draft: DraftBody) => unknown,
): Promise<string[]> {
  const store = context.drafts;
  if (store === undefined) {
    return [];
  }
  const ids = (await store.list()).map(({ app }) => app);
  const changed: string[] = [];
  for (const id of ids) {
    await withWriteLock(
      context.repoDir,
      async () => {
        const { version, draft } = await store.get(id);
        if (draft === undefined) {
          return;
        }
        const next = rewrite(draft);
        if (JSON.stringify(next) === JSON.stringify(draft) || !Value.Check(DraftBody, next)) {
          return;
        }
        written(await store.update(id, version, next), id);
        changed.push(id);
      },
      { signal: context.signal },
    );
  }
  return changed;
}
