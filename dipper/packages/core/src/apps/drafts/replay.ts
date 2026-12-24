// Pure evaluation of an app's draft (concept/edit-lifecycle.md#app-drafts): replaying ops onto
// the base YAML, computing drift and problems, highlighting changed components, and wording
// changes for Review and commit messages.
import { Value } from "typebox/value";
import { isNode, parseDocument, type Document } from "yaml";
import type { Weekday } from "../../dates/calendar.ts";
import { CommandError } from "../../errors.ts";
import { hashOf } from "../../drafts/text-edit.ts";
import { fieldsOf } from "../../json.ts";
import { keepFormat } from "../../repo/yaml-print.ts";
import { checkApp } from "../check.ts";
import { filesIn, sameCode, withCode, type CodeFiles } from "../components/code.ts";
import { applyOp, reapplyOp } from "../ops/apply.ts";
import type { AppOp, App, Component } from "@dipper/contracts";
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
  const checked = checkApp(doc.toJS(), weekStart);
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
function restored(current: Document, text: string, weekStart: Weekday): Document {
  const doc = withSettings(formatted(text), current, SETTINGS);
  if (appIn(doc, weekStart) === undefined) {
    throw new CommandError("invalid_input", "That version of the app no longer checks.");
  }
  return doc;
}

/** Returns a copy of the document with the change applied. Throws if it doesn't apply. */
function applyEntry(doc: Document, entry: DraftEntry, weekStart: Weekday): Document {
  return entry.kind === "restore"
    ? restored(doc, entry.text, weekStart)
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
  const { from, rest } = keptStart(asked) ?? {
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
 * draw. Throws at the first that doesn't. Returns the document they leave, which is kept, so
 * callers must not change it.
 */
export function checkAdded(
  text: string,
  entries: readonly DraftEntry[],
  added: readonly DraftEntry[],
  weekStart: Weekday,
): Document {
  const before = replayAll({ mode: "strict", text, entries, weekStart });
  const doc = added.reduce(
    (current, entry) =>
      entry.kind === "restore"
        ? restored(current, entry.text, weekStart)
        : applyOp(current, entry.op, weekStart),
    before.doc,
  );
  // Replaying a change made with fixed sections, as new ones are, leaves what applying it did.
  if (added.every((entry) => entry.kind === "restore" || entry.fixedSections === true)) {
    const all = { mode: "strict", text, entries: [...entries, ...added], weekStart } as const;
    keep(all, { doc, skipped: [] });
  }
  return doc;
}

/** Applies each change that still applies, and lists the ones that don't. */
function replayWhatApplies(
  text: string,
  code: CodeFiles,
  entries: readonly DraftEntry[],
  weekStart: Weekday,
): Replayed & { readonly files: CodeFiles } {
  const { doc, skipped: refused } = replayAll({ mode: "skipping", text, entries, weekStart });
  const skipped: Skipped[] = [];
  let files = code;
  for (const entry of entries) {
    const before = refused.find((each) => each.entry.id === entry.id);
    try {
      files = before === undefined ? withCode(files, entry) : files;
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      skipped.push({ entry, reason: error.message });
    }
    skipped.push(...(before === undefined ? [] : [before]));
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
  const folders = [...Object.keys(from), ...Object.keys(to)].map(
    (path) => path.split("/")[1] ?? "",
  );
  return new Set(folders.filter((folder) => !sameCode(filesIn(from, folder), filesIn(to, folder))));
}

/** A component's title, or its id when it has none. */
export type TitleOf = (component: string) => string;

const WORDS: Readonly<Record<AppOp["op"], string>> = {
  "component.add": "add",
  "component.update": "change",
  "component.remove": "remove",
  "component.code": "change the code of",
  "layout.move": "move",
  "layout.resize": "resize",
  "dataset.add": "add dataset",
  "dataset.update": "change dataset",
  "dataset.remove": "remove dataset",
  "input.add": "add input",
  "input.update": "change input",
  "input.configure": "configure filter",
  "input.remove": "remove input",
  "callout.add": "add callout",
  "callout.update": "change callout",
  "callout.remove": "remove callout",
  "driver_tree.node.add": "add node to",
  "driver_tree.node.update": "change node in",
  "driver_tree.node.remove": "remove node from",
  "driver_tree.node.move": "move node in",
  "document.block.replace": "replace document blocks",
  "document.block.add": "add block",
  "document.block.update": "change block",
  "document.block.move": "move block",
  "document.block.remove": "remove block",
};

function describeOp(op: AppOp, titleOf: TitleOf): string {
  if (op.op === "component.add") {
    return `add ${op.component.title ?? op.component.id}`;
  }
  if (op.op === "document.block.add") {
    return op.block.type === "component"
      ? `add ${op.block.component.title ?? op.block.component.id}`
      : `add ${op.block.type} block`;
  }
  if (op.op === "document.block.replace" || "callout" in op) {
    return WORDS[op.op];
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
): readonly string[] {
  const words = [
    ...(created ? ["create the app"] : []),
    ...entries.map((entry) => describeEntry(entry, titleOf)),
  ].filter((word, i, all) => word !== all[i - 1]);
  const rest = words.length - NAMED;
  return rest > 1 ? [...words.slice(0, NAMED), `and ${String(rest)} more changes`] : words;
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
 * channel, resize Revenue trend. Undefined for no changes.
 */
export function changesSentence(
  entries: readonly DraftEntry[],
  titleOf: TitleOf,
  created: boolean,
): string | undefined {
  const text = changeWords(entries, titleOf, created).join(", ");
  return text === "" ? undefined : `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

export interface DraftState {
  /** The app file publish would write. */
  readonly doc: Document;
  /** The code of its custom components, after the draft's changes. */
  readonly files: CodeFiles;
  /** The app in it, unless it has problems. */
  readonly app: App | undefined;
  /** The published app, unless it was never published or its file has problems. */
  readonly published: App | undefined;
  /** Whether the published file changed since, besides its settings, or code the draft replaces. */
  readonly drift: boolean;
  /** Why the draft can't be published. */
  readonly problems: readonly string[];
}

/** Titles from the first app that has the component, falling back to its id. */
export function titlesIn(...apps: (App | undefined)[]): TitleOf {
  const maps = apps.map(componentsOf);
  return (id) => maps.map((map) => map.get(id)?.title).find((title) => title !== undefined) ?? id;
}

function fileProblems(doc: Document, weekStart: Weekday): string[] {
  const checked = checkApp(doc.toJS(), weekStart);
  return checked.ok ? [] : [...checked.problems];
}

function skippedProblems(skipped: readonly Skipped[], titleOf: TitleOf): string[] {
  return skipped.map(
    ({ entry, reason }) =>
      `The change "${describeEntry(entry, titleOf)}" by ${entry.by} no longer applies: ${reason}`,
  );
}

/**
 * Which top-level keys of the published file changed since the draft began: its settings, which
 * their own commands change and commit right away, and the rest, which is drift.
 */
export function changedSince(
  base: Document,
  now: Document,
): { settings: string[]; drift: boolean } {
  const [was, is] = [fieldsOf(base.toJS()), fieldsOf(now.toJS())];
  const changed = [...new Set([...was.keys(), ...is.keys()])].filter(
    (key) => !Value.Equal(was.get(key), is.get(key)),
  );
  const settings = changed.filter((key) => FILE_SETTINGS.includes(key));
  return { settings, drift: changed.length > settings.length };
}

/**
 * Whether a file of code that the draft replaces is no longer the one it was when the draft began.
 * Patches and other files' code apply to the code as it is now, so they lose nothing.
 */
function codeChanged(draft: DraftBody, code: CodeFiles): boolean {
  const was = draft.base.code;
  if (was === undefined) {
    return false;
  }
  const replaced = draft.entries.flatMap((entry) => {
    if (entry.kind === "restore") {
      return [...Object.keys(was), ...Object.keys(code)];
    }
    const { op } = entry;
    return op.op === "component.code"
      ? Object.keys(op.files ?? {}).map((path) => `components/${op.name}/${path}`)
      : [];
  });
  return replaced.some((path) => {
    const now = code[path];
    return was[path] !== (now === undefined ? undefined : hashOf(now));
  });
}

/** Why the draft can't be published whatever its changes: the file it is for was taken or lost. */
export function fileGone(
  draft: DraftBody,
  text: string | undefined,
  published: App | undefined,
): string[] {
  if (draft.base.hash === null) {
    return text === undefined ? [] : [`Someone published an app ${draft.app} meanwhile.`];
  }
  if (text === undefined || published === undefined) {
    const gone = text === undefined ? "was removed" : "has problems";
    return [`The published app's file ${gone}, so the draft can't be published.`];
  }
  return [];
}

/**
 * The draft against the published file's text now: undefined when there is no file. A draft of an
 * app never published needs no file there; any other needs one that still checks. The draft's
 * changes always apply to the file it started from, so a publish replaces whatever else changed
 * in the published file since, except its settings (concept/edit-lifecycle.md#drift).
 */
export function draftState(
  draft: DraftBody,
  text: string | undefined,
  weekStart: Weekday,
  code: CodeFiles = {},
): DraftState {
  const published = text === undefined ? undefined : appIn(parseDocument(text), weekStart);
  const gone = fileGone(draft, text, published);
  const {
    doc: replayed,
    files,
    skipped,
  } = replayWhatApplies(draft.base.text, code, draft.entries, weekStart);
  const now = draft.base.hash === null || published === undefined ? undefined : text;
  // Most drafts are of a file that hasn't changed since, which there is no need to parse twice.
  const { settings, drift } =
    now === undefined || now === draft.base.text
      ? { settings: [], drift: false }
      : changedSince(parseDocument(draft.base.text), parseDocument(now));
  const doc =
    now === undefined || settings.length === 0
      ? replayed
      : withSettings(replayed, parseDocument(now), settings);
  const app = appIn(doc, weekStart);
  return {
    doc,
    files,
    app,
    published,
    drift: drift || codeChanged(draft, code),
    problems: [
      ...gone,
      ...skippedProblems(skipped, titlesIn(published, app)),
      ...fileProblems(doc, weekStart),
    ],
  };
}
