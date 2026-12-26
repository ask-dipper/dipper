// The numbers a cube's draft moves (concept/metrics.md#changing-the-model): what the draft changes
// or reaches (edit-moves.ts), as the live model has it and as the draft makes it, over the same
// periods. Cube runs both with the person's own groups, so a preview shows nobody data their
// groups can't query. What has no numbers is said, with why.
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { cubeCouldNotRun, loadMembers, type CubeConnection, type Members } from "../cube/client.ts";
import type { QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { previewNumbers, type Numbers } from "../metrics/preview.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import type { Move } from "./edit-moves.ts";
import type { CubeEditPlan } from "./edit-plan.ts";
import type { ChangedNumbers, CubeEditPreviewResult } from "./edit-told.ts";

/** The model as published, or as the draft makes it: how it is asked, and what the person may query. */
interface Version {
  readonly side: "before" | "after";
  readonly words: string;
  readonly cube: CubeConnection;
  readonly visible: Members;
}

interface Reading {
  readonly version: Version;
  readonly value: Numbers | CommandError;
}

/** Keep a query failure separate from an empty result and from a member that didn't exist. */
async function run(context: Context, move: Move, version: Version): Promise<Reading> {
  const { metrics, segment, dates } = move;
  try {
    const value = await previewNumbers(
      context,
      version.cube,
      { metrics, ...(segment === undefined ? {} : { segments: [segment] }) },
      dates[version.side],
    );
    return { version, value };
  } catch (error) {
    if (error instanceof CommandError) {
      return { version, value: error };
    }
    throw error;
  }
}

/** The versions of the model a move is in: a new metric isn't in the published one. */
function versionsOf({ change }: Move, now: Version, drafted: Version): Version[] {
  if (change === "added") {
    return [drafted];
  }
  return change === "removed" ? [now] : [drafted, now];
}

/** Say exactly which version the viewer cannot query. */
function unavailable(names: readonly string[], versions: readonly Version[]): string[] {
  return versions.flatMap(({ visible, words }) => {
    const hidden = names.filter((name) => !visible.has(name));
    return hidden.length === 0 ? [] : [`You can't query ${hidden.join(", ")} ${words}.`];
  });
}

/** The move with only the metrics the person can query in each version, and why any is left out. */
function seenOf(move: Move, versions: readonly Version[]): { seen?: Move; without: string[] } {
  const { metrics, segment, cube } = move;
  const where = versions.map(({ words }) => words).join(" and ");
  const open = metrics.filter((name) => versions.every(({ visible }) => visible.has(name)));
  if (segment === undefined) {
    return {
      ...(open.length === 0 ? {} : { seen: { ...move, metrics: open } }),
      without: unavailable(metrics, versions),
    };
  }
  const hidden = unavailable([segment], versions);
  if (hidden.length > 0) {
    return { without: hidden };
  }
  const [first] = open;
  return first === undefined
    ? { without: [`No metric on ${cube} is available ${where} to show the effect of ${segment}.`] }
    : { seen: { ...move, metrics: [first] }, without: [] };
}

const NOTHING_MOVES =
  "No metric or segment calculation changed, so there are no numbers to compare.";

interface Report {
  readonly numbers: ChangedNumbers[];
  readonly without: string[];
  /** Bound the work of isolating a failed query across the whole preview. */
  retries: number;
}

/** Only split a query Cube rejected. Timeouts and connection failures affect every metric. */
function rejected({ value }: Reading): boolean {
  return (
    value instanceof CommandError && (cubeCouldNotRun(value) || value.code === "invalid_input")
  );
}

/** Keep the date column and this metric from the side that already succeeded. */
function single(reading: Reading, metrics: string[], name: string): Reading {
  const { version, value } = reading;
  if (value instanceof CommandError) {
    return reading;
  }
  const keep = (column: string) => column === name || !metrics.includes(column);
  const select = (result: QueryResult | null): QueryResult | null =>
    result && {
      ...result,
      columns: result.columns.filter((column) => keep(column.name)),
      rows: result.rows.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([column]) => keep(column))),
      ),
    };
  return {
    version,
    value: { ...value, total: select(value.total), byMonth: select(value.byMonth) },
  };
}

/** Report any successful side even when the other could not run. */
function record(report: Report, move: Move, readings: Reading[]): void {
  const { dates: _dates, ...named } = move;
  const shown: ChangedNumbers = { ...named, before: null, after: null };
  for (const { version, value } of readings) {
    if (value instanceof CommandError) {
      const what = [move.segment, ...move.metrics].filter((name) => name !== undefined).join(", ");
      report.without.push(`Cube couldn't run ${what} ${version.words}. ${value.message}`);
    } else if (value.total !== null) {
      const { total, byMonth, ...periods } = value;
      shown[version.side] = { total, byMonth };
      Object.assign(shown, periods);
    }
  }
  if (shown.before !== null || shown.after !== null) {
    report.numbers.push(shown);
  }
}

/** Retry just the failed side, one metric at a time. No retry can add an unapproved member. */
async function compare(
  context: Context,
  move: Move,
  versions: Version[],
  report: Report,
): Promise<void> {
  const { seen, without } = seenOf(move, versions);
  report.without.push(...without);
  if (seen === undefined) {
    return;
  }
  const batch: Reading[] = [];
  for (const version of versions) {
    batch.push(await run(context, seen, version));
  }
  const { metrics } = seen;
  if (metrics.length === 1 || !batch.some(rejected) || metrics.length > report.retries) {
    record(report, seen, batch);
    return;
  }
  report.retries -= metrics.length;
  for (const name of metrics) {
    const one = { ...seen, metrics: [name] };
    const results: Reading[] = [];
    for (const reading of batch) {
      results.push(
        rejected(reading)
          ? await run(context, one, reading.version)
          : single(reading, metrics, name),
      );
    }
    record(report, one, results);
  }
}

/** What Cube has for each move, one after another, so it is asked for one cube's numbers at a time. */
async function ranMoves(
  context: Context,
  plan: CubeEditPlan,
  moves: readonly Move[],
): Promise<{ numbers: ChangedNumbers[]; without: string[] }> {
  if (moves.length === 0) {
    return { numbers: [], without: [] };
  }
  const groups = policyNamesOf(context.person);
  const versionOf = async (
    side: Version["side"],
    cube: CubeConnection,
    words: string,
  ): Promise<Version> => ({ side, cube, words, visible: await loadMembers(cube, groups) });
  const now = await versionOf("before", context.cube, "as published");
  return withSavedDraft(context, [plan], async (cube) => {
    const drafted = await versionOf("after", cube, "as drafted");
    const report: Report = { numbers: [], without: [], retries: 12 };
    for (const move of moves) {
      await compare(context, move, versionsOf(move, now, drafted), report);
    }
    return report;
  });
}

/** What the draft moves before and after, and why the rest of what it changes has no numbers. */
export async function editNumbers(
  context: Context,
  plan: CubeEditPlan,
): Promise<Pick<CubeEditPreviewResult, "numbers" | "noNumbers">> {
  const preview = plan.previewMoves();
  const { numbers, without } = await ranMoves(context, plan, preview.moves);
  const noNumbers = [...without, ...preview.without];
  return {
    numbers,
    noNumbers: numbers.length + noNumbers.length === 0 ? [NOTHING_MOVES] : noNumbers,
  };
}
