// A file as it is now against the file a draft would write, line by line, for the pages that show
// a draft's SQL and YAML as they would change (concept/interface.md#drafts-in-the-app), and for an
// AI model that reads a preview of a long one.

export type DiffLine =
  | { readonly change: "same" | "removed" | "added"; readonly text: string }
  /** Kept lines left out between two changes, far from either. */
  | { readonly change: "folded"; readonly count: number };

/** How many kept lines show on each side of a change. */
const CONTEXT = 2;

const linesOf = (text: string | undefined): string[] =>
  text === undefined || text === "" ? [] : text.replace(/\n$/, "").split("\n");

/** For each pair of positions, the longest run of lines the rest of both files share. */
function commonRuns(before: readonly string[], after: readonly string[]): number[][] {
  const runs = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(after.length + 1).fill(0),
  );
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      const row = runs[i] ?? [];
      row[j] =
        before[i] === after[j]
          ? (runs[i + 1]?.[j + 1] ?? 0) + 1
          : Math.max(runs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  return runs;
}

/** Every line of both files, kept, removed, or added, in order. */
function allLines(before: readonly string[], after: readonly string[]): DiffLine[] {
  const table = commonRuns(before, after);
  const runs = (i: number, j: number): number => table[i]?.[j] ?? 0;
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    const kept = before[i];
    if (kept !== undefined && kept === after[j]) {
      lines.push({ change: "same", text: kept });
      i += 1;
      j += 1;
    } else if (kept !== undefined && runs(i + 1, j) >= runs(i, j + 1)) {
      lines.push({ change: "removed", text: kept });
      i += 1;
    } else {
      lines.push({ change: "added", text: after[j] ?? "" });
      j += 1;
    }
  }
  return lines;
}

/** Whether the line at this index is within CONTEXT lines of a change. */
function nearChange(lines: readonly DiffLine[], at: number): boolean {
  return lines
    .slice(Math.max(0, at - CONTEXT), at + CONTEXT + 1)
    .some(({ change }) => change !== "same");
}

/** Only compare the changed region, then fold lines far from any change. */
export function lineDiff(before: string | undefined, after: string): DiffLine[] | undefined {
  const lines = changedLines(linesOf(before), linesOf(after));
  if (lines === undefined) {
    return undefined;
  }
  const shown: DiffLine[] = [];
  lines.forEach((line, at) => {
    if (line.change !== "same" || nearChange(lines, at)) {
      shown.push(line);
      return;
    }
    const last = shown.at(-1);
    if (last?.change === "folded") {
      shown[shown.length - 1] = { change: "folded", count: last.count + 1 };
    } else {
      shown.push({ change: "folded", count: 1 });
    }
  });
  return shown;
}

/** More lines than this take too long to compare. */
const MOST_LINES = 3000;

const SIGN = { same: " ", removed: "-", added: "+" } as const;

/** Keep the common edges out of the quadratic comparison, even for a large file with a small edit. */
function changedLines(before: string[], after: string[]): DiffLine[] | undefined {
  const end = Math.min(before.length, after.length);
  let start = 0;
  let tail = 0;
  while (start < end && before[start] === after[start]) {
    start += 1;
  }
  while (start + tail < end && before.at(-tail - 1) === after.at(-tail - 1)) {
    tail += 1;
  }
  const middle = (lines: string[]) => lines.slice(start, lines.length - tail);
  if (Math.max(before.length, after.length) - start - tail > MOST_LINES) {
    return undefined;
  }
  return [
    ...before.slice(0, start).map((text) => ({ change: "same" as const, text })),
    ...allLines(middle(before), middle(after)),
    ...before.slice(before.length - tail).map((text) => ({ change: "same" as const, text })),
  ];
}

/** The two files' changed lines as text, marked - or +. Omit huge rewrites rather than comparing unbounded files. */
export function diffText(before: string, after: string): string | undefined {
  return lineDiff(before, after)
    ?.map((line) =>
      line.change === "folded"
        ? `... ${String(line.count)} unchanged`
        : `${SIGN[line.change]}${line.text}`,
    )
    .join("\n");
}
