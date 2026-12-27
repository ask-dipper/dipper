// Replayed drafts, kept between requests so that a change to a draft applies that change and not
// every earlier one again. Each is found by a hash of all that made it: the base file, the calendar
// setting, and the changes in order. Undoing a change, restoring a version, or a new base file
// makes another hash, so nothing here goes stale. Each server keeps its own, which a restart empties.
import { createHash } from "node:crypto";
import type { Document } from "yaml";
import type { Weekday } from "../../dates/calendar.ts";
import type { DraftEntry } from "./schema.ts";

/** A change that didn't apply, and why. */
export interface Skipped {
  readonly entry: DraftEntry;
  readonly reason: string;
}

/** What replaying a draft leaves. */
export interface Replayed {
  readonly doc: Document;
  /** The changes that no longer apply. */
  readonly skipped: readonly Skipped[];
}

/** The changes to replay, and what they apply to. */
export interface Replay {
  /** Whether the first change that doesn't apply stops the replay, or is skipped. */
  readonly mode: "strict" | "skipping";
  readonly text: string;
  readonly entries: readonly DraftEntry[];
  readonly weekStart: Weekday;
}

/** Keep recent edits until either the count or the text budget is full. */
const MAX_KEPT = 256;

/** The most text the kept drafts come from, in characters. A document takes about 20 bytes each. */
const MAX_TEXT = 2_000_000;

/** By key, the least recently used first. */
const kept = new Map<string, { readonly replayed: Replayed; readonly size: number }>();
let used = 0;

/**
 * The longest start of the replay that is kept, and the changes left to apply after it. Callers
 * must not change its document, nor hand it to anyone who might. Undefined when none is kept.
 */
export function keptStart(
  replay: Replay,
): { readonly from: Replayed; readonly rest: readonly DraftEntry[] } | undefined {
  const keys = keysOf(replay);
  for (let applied = keys.length - 1; applied >= 0; applied -= 1) {
    const from = take(keys[applied]);
    // A replay without skips works for both modes. A review that skipped an edit
    // can never be the starting point for a strict replay.
    if (from !== undefined && (replay.mode === "skipping" || from.skipped.length === 0)) {
      return { from, rest: replay.entries.slice(applied) };
    }
  }
  return undefined;
}

/** Keeps what the whole replay left. The document must not change afterwards. */
export function keep(replay: Replay, replayed: Replayed): void {
  const key = keysOf(replay).at(-1);
  const size = replay.entries.reduce(
    (total, entry) => total + JSON.stringify(entry).length,
    replay.text.length,
  );
  if (key === undefined || kept.has(key) || size > MAX_TEXT) {
    return;
  }
  kept.set(key, { replayed, size });
  used += size;
  for (const [oldest, { size: freed }] of kept) {
    if (kept.size <= MAX_KEPT && used <= MAX_TEXT) {
      break;
    }
    kept.delete(oldest);
    used -= freed;
  }
}

/** The kept replay, now the most recently used. */
function take(key: string | undefined): Replayed | undefined {
  const found = key === undefined ? undefined : kept.get(key);
  if (key === undefined || found === undefined) {
    return undefined;
  }
  kept.delete(key);
  kept.set(key, found);
  return found.replayed;
}

/**
 * The key of each start of the replay: the base file alone, then with each change in turn. A key
 * covers a change's whole content, since its id alone doesn't say what it does.
 */
function keysOf({ text, entries, weekStart }: Replay): string[] {
  let key = hash(JSON.stringify([weekStart, text]));
  return [key, ...entries.map((entry) => (key = hash(key + JSON.stringify(entry))))];
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
