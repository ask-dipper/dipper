// Pure evaluation of an app's draft (concept/edit-lifecycle.md#app-drafts): replaying ops onto
// the base YAML, computing drift and problems, highlighting changed components, and wording
// changes for Review and commit messages.
import { Value } from "typebox/value";
import { isNode, parseDocument, type Document } from "yaml";
import type { Weekday } from "../../dates/calendar.ts";
import { CommandError } from "../../errors.ts";
import { fieldsOf } from "../../json.ts";
import { keepFormat } from "../../repo/yaml-print.ts";
import { checkAppIn } from "../check.ts";
import { filesIn, folderIn, sameCode, withCode, type CodeFiles } from "../components/code.ts";
import { applyOp, reapplyOp, type Editing } from "../ops/apply.ts";
import { isSlideOp, type SlideOp } from "../ops/slides.ts";
import { listed, type AppOp, type App, type Component } from "@dipper/contracts";
import { placedComponents } from "../tree.ts";
import { keep, keptStart, type Replay, type Replayed, type Skipped } from "./replayed.ts";
import type { DraftBody, DraftEntry } from "./schema.ts";

/** The app file's document, printed as Prettier writes YAML, as ops leave it. */
export function formatted(text: string): Document {
  const doc = parseDocument(text);
  keepFormat(doc);
  return doc;
}

/** The app in the document, if it checks. */
export function appIn(doc: Document, weekStart: Weekday): App | undefined {
  const checked = checkAppIn(doc, weekStart);
  return checked.ok ? checked.app : undefined;
}

/**
 * The parts of the app file a restore leaves as they are: its settings, which their own commands
 * change and commit (concept/interface.md#app-and-hub-pages), so a restore can't unlock an app.
 */
export const SETTINGS = ["id", "owner", "locked", "access", "archived", "folder"];

/**
 * The settings a draft never changes, which a publish takes from the published file as it is now,
 * so it can't undo a rename or a lock made while the draft was open.
 */
const FILE_SETTINGS: readonly string[] = [...SETTINGS, "title", "description", "icon", "color"];

/** The document with these keys as `from` has them. */
export function withSettings(
  doc: Document,
  from: Document,
  keys: readonly string[] = FILE_SETTINGS,
): Document {
  const next = doc.clone();
  for (const key of keys) {
    const node: unknown = from.get(key, true);
    if (node === undefined) {
      next.delete(key);
    } else {
      next.set(key, isNode(node) ? node.clone() : node);
    }
  }
  return next;
}

/** An earlier version of the app file, with the current file's settings. */
function restored(current: Document, text: string, weekStart: Weekday): Editing {
  const doc = withSettings(formatted(text), current, SETTINGS);
  const app = appIn(doc, weekStart);
  if (app === undefined) {
    throw new CommandError("invalid_input", "That version of the app no longer checks.");
  }
  return { doc, app };
}

/** Returns a copy of the document with the change applied. Throws if it doesn't apply. */
function applyEntry(doc: Document, entry: DraftEntry, weekStart: Weekday): Document {
  return entry.kind === "restore"
    ? restored(doc, entry.text, weekStart).doc
    : reapplyOp(doc, entry.op, weekStart, entry.fixedSections === true);
}

/** Applies the change, or lists it among the skipped ones when it no longer applies. */
function applyOrSkip(before: Replayed, entry: DraftEntry, weekStart: Weekday): Replayed {
  try {
    return { ...before, doc: applyEntry(before.doc, entry, weekStart) };
  } catch (error) {
    if (!(error instanceof CommandError)) {
      throw error;
    }
    return { ...before, skipped: [...before.skipped, { entry, reason: error.message }] };
  }
}

/** Replays the changes that come after the ones already kept. The document is the kept one. */
function replayAll(asked: Replay): Replayed {
  const kept = keptStart(asked);
  if (kept?.rest.length === 0) {
    return kept.from;
  }
  const { from, rest } = kept ?? {
    from: { doc: formatted(asked.text), skipped: [] },
    rest: asked.entries,
  };
  const result = rest.reduce<Replayed>(
    (before, entry) =>
      asked.mode === "strict"
        ? { ...before, doc: applyEntry(before.doc, entry, asked.weekStart) }
        : applyOrSkip(before, entry, asked.weekStart),
    from,
  );
  keep(asked, result);
  return result;
}

/** Applies each change in turn. Throws at the first that doesn't apply. */
export function replay(text: string, entries: readonly DraftEntry[], weekStart: Weekday): Document {
  return replayAll({ mode: "strict", text, entries, weekStart }).doc.clone();
}

/**
 * Checks that new changes apply in turn after the draft's own, and leave nothing too small to
 * draw. Throws at the first that doesn't. Returns the app and document, which is kept, so
 * callers must not change it.
 */
export function checkAdded(
  text: string,
  entries: readonly DraftEntry[],
  added: readonly DraftEntry[],
  weekStart: Weekday,
): Editing {
  const { doc } = replayAll({ mode: "strict", text, entries, weekStart });
  const result = added.reduce<Editing>(
    (current, entry) =>
      entry.kind === "restore"
        ? restored(current.doc, entry.text, weekStart)
        : applyOp(current, entry.op, weekStart),
    { doc, app: appIn(doc, weekStart) },
  );
  // Replaying a change made with fixed sections, as new ones are, leaves what applying it did.
  if (added.every((entry) => entry.kind === "restore" || entry.fixedSections === true)) {
    const all = { mode: "strict", text, entries: [...entries, ...added], weekStart } as const;
    keep(all, { doc: result.doc, skipped: [] });
  }
  return result;
}

/** The draft's YAML value for dependency checks, including drafts that can't publish. */
export function draftContent({ base, entries }: DraftBody, weekStart: Weekday): unknown {
  return replayAll({ mode: "skipping", text: base.text, entries, weekStart }).doc.toJS();
}

/** Applies each change that still applies, and lists the ones that don't. */
function replayWhatApplies(
  text: string,
  code: CodeFiles,
  entries: readonly DraftEntry[],
  weekStart: Weekday,
): Replayed & { readonly files: CodeFiles } {
  const { doc, skipped: refused } = replayAll({ mode: "skipping", text, entries, weekStart });
  const byId = new Map(refused.map((skip) => [skip.entry.id, skip]));
  const skipped: Skipped[] = [];
  let files = code;
  for (const entry of entries) {
    const before = byId.get(entry.id);
    if (before !== undefined) {
      skipped.push(before);
      continue;
    }
    try {
      files = withCode(files, entry);
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      skipped.push({ entry, reason: error.message });
    }
  }
  return { doc: doc.clone(), files, skipped };
}

/** Each component of the app by id. None for an app that doesn't exist. */
function componentsOf(app: App | undefined): Map<string, Component> {
  return new Map(
    app === undefined
      ? []
      : placedComponents(app).map(({ component }) => [component.id, component]),
  );
}

/** Each component by id, without its place on the grid. */
function unplaced(app: App): Map<string, Component> {
  return new Map([...componentsOf(app)].map(([id, { at: _at, ...component }]) => [id, component]));
}

type ComponentVersion = object | undefined;

function same(a: ComponentVersion, b: ComponentVersion): boolean {
  return a === undefined || b === undefined ? a === b : Value.Equal(a, b);
}

/**
 * The ids of the components a draft changed, added and removed too: those whose definition
 * differs from the published app's, and those in `placed`, the ones a move or a resize named,
 * that sit somewhere else or at another size. A component that only made room for one of those
 * isn't among them.
 */
export function changedComponents(
  from: App | undefined,
  to: App | undefined,
  placed: ReadonlySet<string>,
): string[] {
  const [a, b] = [componentsOf(from), componentsOf(to)];
  const defined = (app: App | undefined): Map<string, Component> =>
    app === undefined ? new Map<string, Component>() : unplaced(app);
  const [was, is] = [defined(from), defined(to)];
  const ids = new Set([...a.keys(), ...b.keys()]);
  return [...ids].filter(
    (id) =>
      !same(was.get(id), is.get(id)) || (placed.has(id) && !same(a.get(id)?.at, b.get(id)?.at)),
  );
}

/** The components whose code differs between the two, in folders such as channel-bubbles. */
export function changedFolders(from: CodeFiles, to: CodeFiles): Set<string> {
  const folders = [...Object.keys(from), ...Object.keys(to)].map(folderIn);
  return new Set(folders.filter((folder) => !sameCode(filesIn(from, folder), filesIn(to, folder))));
}

/** A component's title, or its id when it has none. */
export type TitleOf = (component: string) => string;

const WORDS: Readonly<Record<AppOp["op"], string>> = {
  "component.add": "add",
  "component.update": "change",
  "component.remove": "remove",
  "component.code": "change the code of",
  "app.code": "change",
  "app.instructions": "change the instructions",
  "layout.move": "move",
  "layout.resize": "resize",
  "dataset.add": "add dataset",
  "dataset.update": "change dataset",
  "dataset.remove": "remove dataset",
  "input.add": "add input",
  "input.update": "change input",
  "input.configure": "configure filter",
  "input.remove": "remove input",
  "driver_tree.node.add": "add node to",
  "driver_tree.node.update": "change node in",
  "driver_tree.node.remove": "remove node from",
  "driver_tree.node.move": "move node in",
  "slide.add": "add slide",
  "slide.update": "change slide",
  "slide.remove": "remove slide",
  "slide.reorder": "reorder slides",
  "slide.apply_layout": "apply layout to slide",
  "slide.layout.set": "apply layout to slide",
  "slide.theme.set": "change deck theme",
  "slide.element.add": "add element to slide",
  "slide.element.update": "change element on slide",
  "slide.element.remove": "remove element from slide",
  "slide.frozen.set": "freeze deck numbers",
  "slide.unfreeze": "unfreeze deck numbers",
};

function describeSlideOp(op: SlideOp): string {
  if (op.op === "slide.add") {
    return `add slide ${op.slide.title ?? op.slide.id}`;
  }
  if (
    op.op === "slide.reorder" ||
    op.op === "slide.theme.set" ||
    op.op === "slide.frozen.set" ||
    op.op === "slide.unfreeze"
  ) {
    return WORDS[op.op];
  }
  return "slide" in op ? `${WORDS[op.op]} ${op.slide}` : `${WORDS[op.op]} ${op.id}`;
}

type WholeAppOp = Extract<AppOp, { op: "app.instructions" | "app.code" }>;

function describeAppOp(op: WholeAppOp): string {
  if (op.op === "app.instructions") {
    return op.text === null ? "remove the instructions" : WORDS[op.op];
  }
  const paths = [...Object.keys(op.files ?? {}), ...(op.patches ?? []).map(({ path }) => path)];
  return `${WORDS[op.op]} ${listed([...new Set(paths)])}`;
}

function describeOp(op: AppOp, titleOf: TitleOf): string {
  if (isSlideOp(op)) {
    return describeSlideOp(op);
  }
  if (op.op === "component.add") {
    return `add ${op.component.title ?? op.component.id}`;
  }
  if (op.op === "app.instructions" || op.op === "app.code") {
    return describeAppOp(op);
  }
  if ("component" in op) {
    return `${WORDS[op.op]} ${titleOf(op.component)}`;
  }
  return `${WORDS[op.op]} ${"id" in op ? titleOf(op.id) : op.name}`;
}

/** One change in a few words, such as: resize Revenue trend. */
export function describeEntry(entry: DraftEntry, titleOf: TitleOf): string {
  return entry.kind === "restore"
    ? `restore the version from ${entry.commit.slice(0, 7)}`
    : describeOp(entry.op, titleOf);
}

/** How many changes a commit message names before it counts the rest. */
const NAMED = 4;

/** Each change in a few words, a run of the same change once, the first few named. */
function changeWords(
  entries: readonly DraftEntry[],
  titleOf: TitleOf,
  created: boolean,
  named = NAMED,
): readonly string[] {
  const words = [
    ...(created ? ["create the app"] : []),
    ...entries.map((entry) => describeEntry(entry, titleOf)),
  ].filter((word, i, all) => word !== all[i - 1]);
  const rest = words.length - named;
  return rest > 1 ? [...words.slice(0, named), `and ${String(rest)} more changes`] : words;
}

/**
 * The commit message for publishing the changes, such as: Weekly sales: add Orders by channel,
 * resize Revenue trend. A change made twice in a row is named once.
 */
export function publishMessage(
  title: string,
  entries: readonly DraftEntry[],
  titleOf: TitleOf,
  created: boolean,
): string {
  const words = changeWords(entries, titleOf, created);
  return `${title}: ${words.length === 0 ? "publish" : words.join(", ")}`;
}

/**
 * The changes as one sentence, in the words of the commit message, such as: Add Orders by
 * channel, resize Revenue trend. Undefined for no changes. It names the first few unless told more.
 */
export function changesSentence(
  entries: readonly DraftEntry[],
  titleOf: TitleOf,
  created: boolean,
  named = NAMED,
): string | undefined {
  const text = changeWords(entries, titleOf, created, named).join(", ");
  return text === "" ? undefined : `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

export interface DraftState {
  /** The app file publish would write. */
  readonly doc: Document;
  /** The code of its custom components, after the draft's changes. */
  readonly files: CodeFiles;
  /** The app in it, unless it has problems. */
  readonly app: App | undefined;
  /** The published app, unless it was never published. */
  readonly published: App | undefined;
  /** Whether the published file changed since the draft began, besides its settings. */
  readonly drift: boolean;
  /** Why the draft can't be published. */
  readonly problems: readonly string[];
}

/** Titles from the first app that has the component, falling back to its id. */
export function titlesIn(...apps: (App | undefined)[]): TitleOf {
  const maps = apps.map(componentsOf);
  return (id) => maps.map((map) => map.get(id)?.title).find((title) => title !== undefined) ?? id;
}

function skippedProblems(skipped: readonly Skipped[], titleOf: TitleOf): string[] {
  return skipped.map(
    ({ entry, reason }) =>
      `The change "${describeEntry(entry, titleOf)}" by ${entry.by} no longer applies: ${reason}`,
  );
}

/** Preserve the published settings that changed while this draft was open. Any other change
 * is drift. The common case (unchanged text) needs no YAML parsing. */
export function withLiveSettings(
  draft: DraftBody,
  doc: Document,
  text: string | undefined,
): { doc: Document; drift: boolean } {
  const { base } = draft;
  if (base.hash === null || text === undefined || text === base.text) {
    return { doc, drift: false };
  }
  const now = draft.custom === undefined ? parseDocument(text) : formatted(text);
  const was = fieldsOf(parseDocument(base.text).toJS());
  const is = fieldsOf(now.toJS());
  const changed = [...new Set([...was.keys(), ...is.keys()])].filter(
    (key) => !Value.Equal(was.get(key), is.get(key)),
  );
  const settings = changed.filter((key) => FILE_SETTINGS.includes(key));
  return {
    doc: settings.length === 0 ? doc : withSettings(doc, now, settings),
    drift: changed.length > settings.length,
  };
}

/** Why the draft can't be published whatever its changes: the file it is for was taken or lost. */
function fileGone(draft: DraftBody, published: App | undefined): string[] {
  if (draft.base.hash === null) {
    return published === undefined ? [] : [`Someone published an app ${draft.app} meanwhile.`];
  }
  return published === undefined
    ? ["The published app's file was removed, so the draft can't be published."]
    : [];
}

/** Replay against the draft's own base. The open already checked the published file and
 * authorized the person against it (concept/edit-lifecycle.md#drift). */
export function draftState(
  draft: DraftBody,
  opened: { readonly text: string | undefined; readonly app: App; readonly code: CodeFiles },
  weekStart: Weekday,
): DraftState {
  const published = opened.text === undefined ? undefined : opened.app;
  const {
    doc: replayed,
    files,
    skipped,
  } = replayWhatApplies(draft.base.text, opened.code, draft.entries, weekStart);
  const { doc, drift } = withLiveSettings(draft, replayed, opened.text);
  const checked = checkAppIn(doc, weekStart);
  const app = checked.ok ? checked.app : undefined;
  return {
    doc,
    files,
    app,
    published,
    drift,
    problems: [
      ...fileGone(draft, published),
      ...(skipped.length === 0 ? [] : skippedProblems(skipped, titlesIn(published, app))),
      ...(checked.ok ? [] : checked.problems),
    ],
  };
}
