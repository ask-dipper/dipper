// What a new segment would keep before anyone publishes it (concept/metrics.md#adding-a-segment):
// its cube's metrics over the rows it matches, beside the same metrics over every row, for the
// last 30 completed days. Cube runs it from a draft the live model never holds, with the
// person's own groups.
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMembers, loadQuery, type CubeConnection } from "../cube/client.ts";
import { requestFor } from "../query/request.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import type { ModelCube } from "../model/model.ts";
import type { PlanOptions } from "./draft-deps.ts";
import { planSegment } from "./plan.ts";
import { dateOf, hiddenFrom, previewPeriods } from "./preview.ts";
import type { SegmentDraft } from "./segment-draft.ts";
import type { SegmentPreview } from "../model/segment-preview-result.ts";

/** How many of the cube's metrics a segment's preview shows. */
const MOST_METRICS = 2;

/** The cube's count of rows, when it has one with no filter of its own that the model shows. */
const rowCount = (cube: ModelCube): string | undefined =>
  (cube.measures ?? []).find((measure) => measure.type === "count")?.name;

/**
 * The cube's metrics a segment is shown by, as full names: its count of rows first, then its
 * first metric, each only if the person can query it.
 */
function shownBy(cube: ModelCube, visible: ReadonlyMap<string, unknown>): string[] {
  const first = (cube.measures ?? [])[0]?.name;
  const names = [rowCount(cube), first].filter((name) => name !== undefined);
  return [...new Set(names)]
    .map((name) => `${cube.name}.${name}`)
    .filter((name) => visible.has(name))
    .slice(0, MOST_METRICS);
}

/** The first number in a one-row result's column, if it has one. */
function numberIn(result: QueryResult, column: string): number | undefined {
  const value = result.rows[0]?.[column];
  return typeof value === "number" ? value : undefined;
}

/** The preview of a drafted segment. */
export async function previewSegment(
  context: Context,
  draft: SegmentDraft,
  options?: PlanOptions,
): Promise<SegmentPreview> {
  const plan = await planSegment(context, draft, options);
  const { name, visibleTo, warnings, home } = plan;
  const { title, description, sql } = draft;
  const shown = { name, title, description, sql, visibleTo, warnings };
  const hidden = hiddenFrom(context, visibleTo, "segment");
  if (hidden !== undefined) {
    return { ...shown, hidden, metrics: [], matched: null, all: null, share: null };
  }
  return withSavedDraft(context, [plan], async (cube) => {
    const metrics = shownBy(home, await loadMembers(cube, policyNamesOf(context.person)));
    if (metrics.length === 0) {
      throw new CommandError(
        "invalid_input",
        `${home.name} has no metric you can query to show the segment by. Publish checks it in Cube all the same.`,
      );
    }
    const date = dateOf(home);
    const { days } = previewPeriods(context);
    const over = date === undefined ? {} : dated(date, days);
    const [matched, all] = await Promise.all([
      ask(context, cube, { measures: metrics, segments: [name], ...over }),
      ask(context, cube, { measures: metrics, ...over }),
    ]);
    const count = rowCount(home);
    const counted = count === undefined ? undefined : `${home.name}.${count}`;
    return {
      ...shown,
      ...(date === undefined ? {} : { days }),
      metrics,
      matched,
      all,
      share: counted === undefined ? null : shareOf(matched, all, counted),
    };
  });
}

/** The query's part that keeps it to the days, by the cube's date. */
function dated(
  date: string,
  days: { from: string; to: string },
): Pick<CubeQuery, "timeDimensions"> {
  return { timeDimensions: [{ dimension: date, dateRange: [days.from, days.to] }] };
}

async function ask(context: Context, cube: CubeConnection, query: CubeQuery): Promise<QueryResult> {
  return loadQuery(cube, requestFor(context, query));
}

/** The matched rows as a part of all rows, by the column that counts them. */
function shareOf(matched: QueryResult, all: QueryResult, column: string): number | null {
  const part = numberIn(matched, column);
  const whole = numberIn(all, column);
  return part === undefined || whole === undefined || whole === 0 ? null : part / whole;
}
