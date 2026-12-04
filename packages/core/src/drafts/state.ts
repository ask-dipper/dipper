// What a draft comes to against the published file: the app it would publish, whether the file
// drifted, and the problems that stop a publish. Pure, so Review, publish, and undo all see the
// same answer.
import { parseDocument, type Document } from "yaml";
import { Value } from "typebox/value";
import { checkApp } from "../apps/check.ts";
import type { App } from "../apps/schema.ts";
import type { Weekday } from "../dates/calendar.ts";
import { componentsOf } from "./changed.ts";
import { describeEntry, type TitleOf } from "./message.ts";
import { appIn, FILE_SETTINGS, replayWhatApplies, withSettings, type Skipped } from "./replay.ts";
import type { DraftBody } from "./schema.ts";

export interface DraftState {
  /** The app file publish would write. */
  readonly doc: Document;
  /** The app in it, unless it has problems. */
  readonly app: App | undefined;
  /** The published app, unless it was never published or its file has problems. */
  readonly published: App | undefined;
  /** Whether the published file changed since the draft began, besides its settings. */
  readonly drift: boolean;
  /** Every change that no longer applies. */
  readonly skipped: readonly Skipped[];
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

/** The file's top-level keys, each with its value. */
function keysOf(doc: Document): Map<string, unknown> {
  const value: unknown = doc.toJS();
  return new Map(typeof value === "object" && value !== null ? Object.entries(value) : []);
}

/**
 * Which top-level keys of the published file changed since the draft began: its settings, which
 * their own commands change and commit right away, and the rest, which is drift.
 */
function changedSince(base: Document, now: Document): { settings: string[]; drift: boolean } {
  const [was, is] = [keysOf(base), keysOf(now)];
  const changed = [...new Set([...was.keys(), ...is.keys()])].filter(
    (key) => !Value.Equal(was.get(key), is.get(key)),
  );
  const settings = changed.filter((key) => FILE_SETTINGS.includes(key));
  return { settings, drift: changed.length > settings.length };
}

/** Why the draft can't be published whatever its changes: the file it is for was taken or lost. */
function fileGone(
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
): DraftState {
  const published = text === undefined ? undefined : appIn(parseDocument(text), weekStart);
  const gone = fileGone(draft, text, published);
  const { doc: replayed, skipped } = replayWhatApplies(draft.base.text, draft.entries, weekStart);
  const now = draft.base.hash === null || published === undefined ? undefined : text;
  const { settings, drift } =
    now === undefined
      ? { settings: [], drift: false }
      : changedSince(parseDocument(draft.base.text), parseDocument(now));
  const doc =
    now === undefined || settings.length === 0
      ? replayed
      : withSettings(replayed, parseDocument(now), settings);
  const app = appIn(doc, weekStart);
  return {
    doc,
    app,
    published,
    drift,
    skipped,
    problems: [
      ...gone,
      ...skippedProblems(skipped, titlesIn(published, app)),
      ...fileProblems(doc, weekStart),
    ],
  };
}
