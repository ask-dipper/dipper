// Shared dashboard drafts (concept/edit-lifecycle.md#app-drafts).
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { hasRole } from "../../access/access.ts";
import type { Context } from "../../command.ts";
import { fileStore, type Report } from "../../drafts/file.ts";
import {
  isVersion,
  memoryDrafts,
  mustBeAt,
  stale,
  storeOf,
  type Stored,
} from "../../drafts/store.ts";
import { fits } from "../../drafts/stores.ts";
import { CommandError } from "../../errors.ts";
import { applyRepoChanges, type FileChange } from "../../repo/change.ts";
import { repoText, type RepoChange } from "../../repo/files.ts";
import { withWriteLock, type Held } from "../../repo/lock.ts";
import {
  customCards,
  folderIn,
  replayCode,
  sameCode,
  usedCode,
  type CodeFiles,
} from "../components/code.ts";
import { drawProblems } from "../components/draw.ts";
import { publishedCode, visibleCode } from "../components/shared.ts";
import { reviewCards } from "../components/capabilities.ts";
import { readCode } from "../components/files.ts";
import { cardsWithoutCode, codeProblems, missingCode } from "../components/review.ts";
import { rowsToPublish } from "../analysis/kept.ts";
import { hasCapabilities } from "../capabilities.ts";
import {
  draftRecords,
  keepDiscarded,
  recordsToDiscard,
  tablesToCopy,
  withRecords,
  type RecordsChoice,
} from "../custom/draft-records.ts";
import { appFile, folderProblems, openApp, openAppFile } from "../files.ts";
import { firstPublication, linkOpenedApp } from "../subjects.ts";
import { requireDashboard } from "../workbook.ts";
import {
  driverTree,
  driverTreeDepth,
  AppOp,
  type App,
  type CustomComponent,
  type CustomReview,
  listed,
  shrunkTooFar,
} from "@dipper/contracts";
import { appCan, mustEdit, ownsPrivateDraft } from "../permissions.ts";
import { placedComponents } from "../tree.ts";
import { appCubeProblems } from "../validate.ts";
import {
  appIn,
  changedComponents,
  changedFolders,
  checkAdded,
  describeEntry,
  draftState,
  formatted,
  publishMessage,
  replay,
  titlesIn,
  type DraftState,
} from "./replay.ts";
import {
  DraftBody,
  type AppDraftStore,
  type DiscardedRecords,
  type DraftChange,
  type DraftEntry,
  type DraftView,
} from "./schema.ts";
import { hashOf } from "../../drafts/text-edit.ts";
import {
  publishMarker,
  releaseDraft,
  type Released,
  withDraftRecovery,
  type DraftOpenOptions,
} from "./publication.ts";

type StoredDraft = Stored<DraftBody>;

/** The apps' drafts in a folder on disk. */
export function fileAppDrafts(dir: string, report?: Report): AppDraftStore {
  return fileStore(dir, fits(DraftBody), report);
}

/** The apps' drafts in memory, for tests. */
export function memoryAppDrafts(): AppDraftStore {
  return memoryDrafts<DraftBody>();
}

/** An app opened for its draft. */
interface DraftBase {
  /** The published app, or the draft's for an app never published. Who may do what follows it. */
  readonly app: App;
  /** The published file's text, or undefined for an app never published. */
  readonly text: string | undefined;
  readonly stored: StoredDraft;
}

export interface OpenedAppDraft extends DraftBase {
  /** The published code of the app's custom components. */
  readonly code: CodeFiles;
}

/** The next draft, built from the version we can still write. */
export type NextAppDraft = (
  draft: DraftBody,
  opened: OpenedAppDraft,
) => DraftBody | Promise<DraftBody>;

/**
 * What publish did: the app as published, and the commit message it wrote. A warning says the
 * draft couldn't be cleared; it clears itself the next time it opens.
 */
export interface PublishedApp extends Released {
  readonly app: App;
  readonly message: string;
}

/** The input that asks a read command for the app's draft. */
export const FromDraft = Type.Optional(
  Type.Boolean({
    description:
      "Read the app's draft. Editors only; no draft answers not_found. Dashboard previews include relevant Cube drafts you can read with draft.query. See app.draft.get for the list.",
  }),
);

export const PublishedCubes = Type.Optional(
  Type.Boolean({
    description: "Check the app draft against published cubes only, as app.publish does.",
  }),
);

function draftsOf(context: Context): AppDraftStore {
  return storeOf(context.drafts);
}

export async function publishedText(repoDir: string, id: string): Promise<string | undefined> {
  return repoText(repoDir, appFile(id));
}

function written(version: number | undefined, id: string): number {
  if (version === undefined) {
    throw stale(id);
  }
  return version;
}

/** The app a never-published draft makes, as its owner set it when they created it. */
export function unpublishedApp(draft: DraftBody | undefined, context: Context): App | undefined {
  if (draft?.base.hash !== null) {
    return undefined;
  }
  return appIn(formatted(draft.base.text), context.weekStart);
}

async function readAppDraft(
  context: Context,
  id: string,
  change: boolean,
): Promise<OpenedAppDraft> {
  const base = await draftBase(context, id, change, unpublishedApp);
  requireDashboard(base.app);
  return { ...base, code: await readCode(context.repoDir, id) };
}

/** The same access and drift checks start from the same file in a dashboard or a custom app. */
export async function draftBase(
  context: Context,
  id: string,
  change: boolean,
  unpublished: typeof unpublishedApp,
): Promise<DraftBase> {
  const stored = await draftsOf(context).get(id);
  const { app, text } = await openAppFile(context, id, {
    allowArchived: !change,
    unpublished: () => unpublished(stored.draft, context),
  });
  mustEdit(app, context.person);
  return { app, text, stored };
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
  { change, held }: DraftOpenOptions,
): Promise<OpenedAppDraft> {
  return withDraftRecovery(context, id, async () => readAppDraft(context, id, change), held);
}

function draftIn(opened: OpenedAppDraft): DraftBody {
  const { draft } = opened.stored;
  if (draft === undefined) {
    throw new CommandError("not_found", `${opened.app.title} has no draft.`);
  }
  return draft;
}

interface ReviewedState extends DraftState {
  /** What the app's cards may do besides draw. Unset when they only draw. */
  readonly cards?: CustomReview;
}

async function stateOf(
  context: Context,
  opened: OpenedAppDraft,
  draft: DraftBody,
): Promise<ReviewedState> {
  const state = draftState(draft, opened, context.weekStart);
  if (state.app === undefined) {
    return state;
  }
  const own = folderProblems(draft.app, state.app);
  const small = shrunkTooFar(state.published?.layout ?? [], state.app.layout);
  const code = codeProblems(state.app, {
    ...(await visibleCode(context, state.app)),
    ...state.files,
  });
  const { app, files, published } = state;
  const cards = reviewCards({ app, files }, published && { app: published, files: opened.code });
  const problems = [...state.problems, ...own, ...small, ...code, ...(cards?.problems ?? [])];
  return { ...state, problems, ...(cards === undefined ? {} : { cards: cards.review }) };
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

/** The functions' and tables' files the card's code may use. */
const capabilityFiles = ({ capabilities = {} }: CustomComponent): string[] => [
  ...(capabilities.functions ?? []).map((name) => `functions/${name}.py`),
  ...(capabilities.tables ?? []).map((name) => `tables/${name}.yaml`),
];

/** The components the draft changed, with those whose code it changed. */
function changedIn(draft: DraftBody, state: DraftState, code: CodeFiles): string[] {
  const changed = new Set(changedComponents(state.published, state.app, placedBy(draft)));
  const folders = changedFolders(code, state.files);
  const differs = (path: string): boolean => code[path] !== state.files[path];
  for (const { card, folder } of state.app === undefined ? [] : customCards(state.app)) {
    if ((folder !== undefined && folders.has(folder)) || capabilityFiles(card).some(differs)) {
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
  const review = await reviewOf(context, opened, draftIn(opened));
  return { ...review, version: opened.stored.version };
}

/** What the cards may do besides draw, and what becomes of the records saved while trying them. */
async function cardsReview(
  context: Context,
  { app, cards }: ReviewedState,
  published: boolean,
): Promise<Pick<DraftView, "customReview" | "discard">> {
  if (app === undefined || cards === undefined) {
    return {};
  }
  const discard =
    app.analysis === true ? undefined : await recordsToDiscard(context, app.id, published);
  return {
    customReview: withRecords(cards, await draftRecords(context, app, !published)),
    ...(discard === undefined ? {} : { discard }),
  };
}

async function reviewOf(
  context: Context,
  opened: OpenedAppDraft,
  draft: DraftBody,
): Promise<Omit<DraftView, "version">> {
  const state = await stateOf(context, opened, draft);
  const driverTrees = driverTreesOf(state.app);
  const code =
    state.app === undefined ? [] : codeChanges(opened.code, usedCode(state.app, state.files));
  return {
    id: draft.app,
    published: opened.text !== undefined,
    app: state.app ?? null,
    can: appCan(opened.app, context.person),
    createdAt: draft.createdAt,
    createdBy: draft.createdBy,
    updatedAt: draft.updatedAt,
    changes: changesOf(draft, state),
    changed: changedIn(draft, state, opened.code),
    ...(code.length === 0 ? {} : { code }),
    ...(await cardsReview(context, state, opened.text !== undefined)),
    drift: state.drift,
    problems: [...state.problems],
    ...(driverTrees === undefined ? {} : { driverTrees }),
  };
}

/** The app to read: its draft when `draft` is true, and otherwise the published app. */
export async function appToRead(context: Context, id: string, draft = false): Promise<App> {
  return draft ? (await draftToRead(context, id)).app : openApp(context, id);
}

/** An app with the code of its custom components, shared ones too, from its draft or as published. */
export async function appWithCode(
  context: Context,
  id: string,
  draft = false,
): Promise<{ readonly app: App; readonly files: CodeFiles }> {
  if (draft) {
    const { app, files } = await draftToRead(context, id);
    return { app, files: { ...(await visibleCode(context, app)), ...files } };
  }
  const { repoDir } = context;
  const app = await openApp(context, id);
  const [shared, own] = await Promise.all([publishedCode(repoDir, app), readCode(repoDir, id)]);
  return { app, files: { ...shared, ...own } };
}

async function draftToRead(
  context: Context,
  id: string,
): Promise<{ readonly app: App; readonly files: CodeFiles }> {
  if (!hasRole(context.person, "editor")) {
    throw new CommandError("forbidden", "Only editors can read an app's draft.");
  }
  const opened = await openAppDraft(context, id, { change: false });
  const { app, files, problems } = draftState(draftIn(opened), opened, context.weekStart);
  if (app === undefined) {
    throw new CommandError(
      "invalid_input",
      `The draft of ${opened.app.title} can't be drawn yet: ${problems.join(" ")}`,
    );
  }
  return { app, files };
}

/** A draft with no changes yet, on this base. */
function started(context: Context, id: string, base: DraftBody["base"]): DraftBody {
  const now = context.now().toISOString();
  return {
    app: id,
    base,
    entries: [],
    createdAt: now,
    createdBy: context.person.email,
    updatedAt: now,
  };
}

/** Starts a new never-published app draft under the repo's write lock. */
export async function createAppDraft(
  context: Context,
  id: string,
  text: string | (() => Promise<string>),
  changes: () => Promise<DraftEntry[]> = async () => Promise.resolve([]),
): Promise<void> {
  const store = draftsOf(context);
  await withWriteLock(
    context.repoDir,
    async () => {
      const stored = await store.get(id);
      if (stored.draft !== undefined || (await publishedText(context.repoDir, id)) !== undefined) {
        throw new CommandError("conflict", `There is already an app ${id}. Pick another id.`);
      }
      const content = typeof text === "string" ? text : await text();
      const body = {
        ...started(context, id, { text: content, hash: null }),
        entries: await changes(),
      };
      if ((await store.update(id, stored.version, body)) === undefined) {
        throw new CommandError("conflict", `Someone created ${id} just now. Pick another id.`);
      }
    },
    { signal: context.signal },
  );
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
  const { text } = opened;
  if (text === undefined) {
    return draft;
  }
  return draft === undefined
    ? started(context, id, { text, hash: hashOf(text) })
    : caughtUp(draft, text);
}

async function withEditableDraft<T>(
  context: Context,
  id: string,
  expected: number | undefined,
  change: (opened: OpenedAppDraft) => Promise<T>,
): Promise<T> {
  return withWriteLock(
    context.repoDir,
    async (held) => {
      const opened = await openAppDraft(context, id, { change: true, held });
      mustBeAt(id, opened.stored, expected, { action: "edit", readWith: "app.draft.get" });
      return change(opened);
    },
    { signal: context.signal },
  );
}

async function save(
  context: Context,
  id: string,
  opened: OpenedAppDraft,
  updated: DraftBody | null,
): Promise<number> {
  if (opened.text !== undefined || !ownsPrivateDraft(opened.app, context.person)) {
    await context.beforeEffect?.();
  }
  return written(await draftsOf(context).update(id, opened.stored.version, updated), id);
}

/**
 * Review the change before saving it. A failed component read must leave the draft alone,
 * and a successful edit returns exactly what it saved, even if another editor is next.
 */
export async function changeAppDraft(
  context: Context,
  id: string,
  next: NextAppDraft,
  expected?: number,
): Promise<DraftView> {
  return withEditableDraft(context, id, expected, async (opened) => {
    const draft = current(context, opened, id);
    if (draft === undefined) {
      throw new CommandError("not_found", `There is no app ${id}.`);
    }
    const updated = await next(draft, opened);
    const review = await reviewOf(context, opened, updated);
    return { ...review, version: await save(context, id, opened, updated) };
  });
}

export async function discardAppDraft(
  context: Context,
  app: string,
  version?: number,
): Promise<DiscardedRecords | undefined> {
  return withEditableDraft(context, app, version, async (opened) => {
    const draft = draftIn(opened);
    const dropped = await save(context, app, opened, null);
    if (opened.app.analysis === true) {
      // What a notebook's steps returned goes with it, so a later one of its id never shows them.
      await context.customState?.clearDraftScope(app);
      return undefined;
    }
    const published = opened.text !== undefined;
    if (!published && opened.app.slides !== undefined) {
      // Its comments, pictures and frozen numbers go too, so a later deck of its id never shows them.
      await context.customState?.clearApp(app, opened.app.owner);
    }
    return keepDiscarded(context, { app: opened.app, published, draft, version: dropped });
  });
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
    op,
  }));
}

/** Throws when a card's code isn't there after the changes. */
function requireCode(app: App | undefined, code: CodeFiles, entries: readonly DraftEntry[]): void {
  const files = replayCode(code, entries);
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
  const { app } = checkAdded(draft.base.text, draft.entries, entries, context.weekStart);
  const all = [...draft.entries, ...entries];
  requireCode(app, code, all);
  return {
    ...draft,
    entries: all,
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

/** The draft or the published file moved on while a publish was being checked. */
export function publishConflict(id: string): CommandError {
  return new CommandError(
    "conflict",
    `The draft of ${id} changed since you read it. Read it again with app.draft.get, then publish that version.`,
  );
}

const unpublishable = (problems: readonly string[]): CommandError =>
  new CommandError("invalid_input", `The draft can't be published: ${problems.join(" ")}`);

/** Refuses a published app's draft with no changes left. A new app may be published empty. */
function requireChanges({ app, text }: OpenedAppDraft, draft: DraftBody): void {
  if (text !== undefined && draft.entries.length === 0) {
    throw new CommandError(
      "invalid_input",
      `The draft of ${app.title} has no changes to publish. Make a change first, or discard the draft.`,
    );
  }
}

const isCodeChange = (entry: DraftEntry): boolean =>
  entry.kind === "op" && (entry.op.op === "component.code" || entry.op.op === "app.code");

/** Refuses a draft that holds only code no card uses, since a publish would save none of it. */
function requireUse(draft: DraftBody, all: CodeFiles, used: CodeFiles, before: CodeFiles): void {
  const extra = Object.keys(all).filter(
    (path) => !Object.hasOwn(used, path) && all[path] !== before[path],
  );
  const unused = [
    ...new Set(extra.map((path) => (path.startsWith("components/") ? folderIn(path) : path))),
  ];
  if (unused.length > 0 && draft.entries.every(isCodeChange) && sameCode(used, before)) {
    throw new CommandError(
      "invalid_input",
      `No card uses the code of ${listed(unused)}. Add a card that draws it, or discard the draft.`,
    );
  }
}

/** The app a publish of the draft writes, once Cube has all it reads. Throws what stops it. */
async function checkedState(context: Context, checked: OpenedAppDraft, draft: DraftBody) {
  const state = await stateOf(context, checked, draft);
  const { app, doc } = state;
  const problems =
    app === undefined || state.problems.length > 0
      ? state.problems
      : await appCubeProblems(context, app);
  if (app === undefined || problems.length > 0) {
    throw unpublishable(problems);
  }
  return { state, app, text: doc.toString(), files: usedCode(app, state.files) };
}

/**
 * Where the records saved in the draft go: a table's to the live app on its first publish, unless the
 * person said not to, and the rest aside. Undefined when the draft could hold none.
 */
async function copiedRecords(
  context: Context,
  app: App,
  { text, app: opened }: OpenedAppDraft,
  choice: RecordsChoice | undefined,
): Promise<string[] | undefined> {
  if (app.analysis === true) {
    return undefined;
  }
  const saves =
    hasCapabilities(app) ||
    hasCapabilities(opened) ||
    ((await context.customState?.countRecords(app.id, "draft")) ?? []).length > 0;
  return saves ? [...tablesToCopy(app, text === undefined, choice)] : undefined;
}

/** What a publish of the draft takes besides the version read. */
interface PublishChoices {
  /** The model its data is checked against: the published one, or the one published with it. */
  readonly over?: Context | undefined;
  readonly records?: RecordsChoice | undefined;
}

/** A checked draft, ready to write under the repo lock, on its own or with the model it reads. */
export interface AppPublication {
  readonly app: App;
  readonly message: string;
  readonly files: readonly RepoChange[];
  /** Refuses when the draft or the published app changed since it was checked. */
  readonly verify: (held: Held) => Promise<void>;
  /** Notes the commit about to be made, so an interrupted publish can be finished. */
  readonly mark: () => Promise<void>;
  /** Clears the draft once the commit is made. */
  readonly release: () => Promise<Released>;
}

export async function prepareAppPublish(
  context: Context,
  id: string,
  expected: number | undefined,
  { over = context, records }: PublishChoices = {},
): Promise<AppPublication> {
  const checked = await openAppDraft(context, id, { change: true });
  mustBeAt(id, checked.stored, expected, { action: "publish", readWith: "app.draft.get" });
  const draft = draftIn(checked);
  requireChanges(checked, draft);
  const { state, app, text, files } = await checkedState(over, checked, draft);
  requireUse(draft, state.files, files, checked.code);
  const all = { ...(await publishedCode(context.repoDir, app)), ...files };
  const undrawn = await drawProblems(over, app, all, {
    draft: true,
    only: toDraw(draft, state, app, checked.code),
  });
  if (undrawn.length > 0) {
    throw unpublishable(undrawn);
  }
  const changes = [
    ...(await firstPublication(context, id, checked.text)),
    ...publishChanges(id, text, files, checked),
  ];
  const copyRecords = await copiedRecords(context, app, checked, records);
  const sending: DraftBody = {
    ...draft,
    sent: {
      ...publishMarker(draft, text, sameCode(files, checked.code) ? undefined : files),
      ...(copyRecords === undefined ? {} : { copyRecords }),
    },
  };
  let marked = checked.stored.version;
  return {
    app,
    message: publishMessage(
      app.title,
      draft.entries,
      titlesIn(state.published, app),
      checked.text === undefined,
    ),
    files: changes.map(({ file, text: next }) => ({ file, text: next })),
    verify: async (held) => {
      const opened = await openAppDraft(context, id, { change: true, held });
      if (
        !isVersion(opened.stored, checked.stored.version) ||
        opened.text !== checked.text ||
        !sameCode(opened.code, checked.code)
      ) {
        throw publishConflict(id);
      }
    },
    mark: async () => {
      marked = written(await draftsOf(context).update(id, marked, sending), id);
    },
    release: async () => releaseDraft(context, sending, marked),
  };
}

/**
 * Checks the draft against Cube before taking the repo lock. Under the lock, checks the same
 * draft version and published text still stand before noting, writing, and clearing the draft.
 */
export async function publishAppDraft(
  context: Context,
  id: string,
  expected?: number,
  { records }: Pick<PublishChoices, "records"> = {},
): Promise<PublishedApp> {
  const publication = await prepareAppPublish(context, id, expected, { records });
  const { app, message, files } = publication;
  const publishRows = app.analysis === true ? await rowsToPublish(context, app) : undefined;
  return withWriteLock(
    context.repoDir,
    async (held) => {
      await publication.verify(held);
      const changes = await Promise.all(
        files.map(async (change) => ({
          ...change,
          before: await repoText(context.repoDir, change.file),
        })),
      );
      await publication.mark();
      if (changes.length > 0) {
        await applyRepoChanges(context, changes, message, held.gitRoot, false);
      }
      await publishRows?.();
      await linkOpenedApp(context, app, "published");
      return { app, message, ...(await publication.release()) };
    },
    { signal: context.signal },
  );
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
