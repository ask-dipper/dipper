// Groups quiet routine runs into collapsible blocks and paginates older runs while keeping each
// row's flat index in sync with conversation-wide answer ratings.
import type { Row } from "./rows.ts";

/** How many routine runs show initially before offering "Show earlier runs". */
export const INITIAL_VISIBLE_RUNS = 5;

/** How many additional earlier runs each click reveals. */
export const RUNS_PAGE_SIZE = 10;

type DividerRow = Extract<Row, { readonly kind: "divider" }>;

export interface TranscriptEntry {
  readonly key: string;
  readonly row: Row;
  readonly index: number;
}

type QuietDividerEntry = TranscriptEntry & { readonly row: DividerRow };

export type DisplayBlock =
  | { readonly kind: "row"; readonly entry: TranscriptEntry }
  | {
      readonly kind: "quiet";
      readonly divider: QuietDividerEntry;
      readonly entries: readonly TranscriptEntry[];
    };

const QUIET_BOUNDARIES = new Set<Row["kind"]>([
  "divider",
  "person",
  "answers",
  "dipper",
  "progress",
  "waiting",
]);

/** Groups quiet divider rows with their run's steps and reply until the next conversation boundary. */
export function displayBlocks(entries: readonly TranscriptEntry[]): DisplayBlock[] {
  const blocks: DisplayBlock[] = [];
  let quiet:
    { readonly divider: QuietDividerEntry; readonly entries: TranscriptEntry[] } | undefined;
  const flush = (): void => {
    if (quiet !== undefined) {
      blocks.push({ kind: "quiet", divider: quiet.divider, entries: quiet.entries });
      quiet = undefined;
    }
  };
  for (const entry of entries) {
    if (entry.row.kind === "divider" && entry.row.quiet === true) {
      flush();
      quiet = { divider: { ...entry, row: entry.row }, entries: [] };
      continue;
    }
    if (quiet !== undefined && !QUIET_BOUNDARIES.has(entry.row.kind)) {
      quiet.entries.push(entry);
      continue;
    }
    flush();
    blocks.push({ kind: "row", entry });
  }
  flush();
  return blocks;
}

const isRunStart = (block: DisplayBlock): boolean =>
  block.kind === "quiet" || block.entry.row.kind === "divider";

/** Slices display blocks to the newest `visibleRuns` routine runs, reporting how many remain hidden. */
export function paginateBlocks(
  blocks: readonly DisplayBlock[],
  visibleRuns: number,
): { readonly hiddenRuns: number; readonly visible: readonly DisplayBlock[] } {
  const limit = Math.max(1, visibleRuns);
  const runStarts = blocks.flatMap((block, index) => (isRunStart(block) ? [index] : []));
  if (runStarts.length <= limit) {
    return { hiddenRuns: 0, visible: blocks };
  }
  const hiddenRuns = runStarts.length - limit;
  const cut = runStarts[hiddenRuns];
  return cut === undefined
    ? { hiddenRuns: 0, visible: blocks }
    : { hiddenRuns, visible: blocks.slice(cut) };
}
