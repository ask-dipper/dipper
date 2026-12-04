// Turns a draft's changes into an app file: each change applied in turn to the file the draft
// started from (concept/edit-lifecycle.md).
import { createHash } from "node:crypto";
import { isNode, parseDocument, type Document } from "yaml";
import { checkApp } from "../apps/check.ts";
import { applyOp, reapplyOp } from "../apps/ops/apply.ts";
import { keepFormat } from "../repo/yaml-print.ts";
import type { App } from "../apps/schema.ts";
import type { Weekday } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import type { DraftEntry } from "./schema.ts";

/** What tells two versions of a file apart. */
export function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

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
const SETTINGS = ["id", "owner", "locked", "access", "archived"];

/**
 * The settings a draft never changes, which a publish takes from the published file as it is now,
 * so it can't undo a rename or a lock made while the draft was open.
 */
export const FILE_SETTINGS: readonly string[] = [...SETTINGS, "title", "icon", "color"];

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
    : reapplyOp(doc, entry.op, weekStart);
}

/** Applies each change in turn. Throws at the first that doesn't apply. */
export function replay(text: string, entries: readonly DraftEntry[], weekStart: Weekday): Document {
  return entries.reduce((doc, entry) => applyEntry(doc, entry, weekStart), formatted(text));
}

/**
 * Applies the draft's changes, then new ones in turn, which must each apply and leave nothing too
 * small to draw. Throws at the first that doesn't.
 */
export function replayWith(
  text: string,
  entries: readonly DraftEntry[],
  added: readonly DraftEntry[],
  weekStart: Weekday,
): Document {
  return added.reduce(
    (doc, entry) =>
      entry.kind === "restore"
        ? restored(doc, entry.text, weekStart)
        : applyOp(doc, entry.op, weekStart),
    replay(text, entries, weekStart),
  );
}

/** A change that didn't apply, and why. */
export interface Skipped {
  readonly entry: DraftEntry;
  readonly reason: string;
}

/** Applies each change that still applies, and lists the ones that don't. */
export function replayWhatApplies(
  text: string,
  entries: readonly DraftEntry[],
  weekStart: Weekday,
): { readonly doc: Document; readonly skipped: Skipped[] } {
  const skipped: Skipped[] = [];
  let doc = formatted(text);
  for (const entry of entries) {
    try {
      doc = applyEntry(doc, entry, weekStart);
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      skipped.push({ entry, reason: error.message });
    }
  }
  return { doc, skipped };
}
