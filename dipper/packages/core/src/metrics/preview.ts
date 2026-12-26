// What a new metric would show before anyone publishes it (concept/metrics.md#adding-a-metric):
// its numbers over the last 30 completed days and the last 12 completed months, beside the
// metrics nearest to it. Cube runs it from a draft the live model never holds, with the person's
// own groups, so a preview shows nobody data their groups can't query.
import Type from "typebox";
import { Value } from "typebox/value";
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMembers, loadQuery, type CubeConnection } from "../cube/client.ts";
import { requestFor } from "../query/request.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { addDays, addUnits, startOf, todayIn } from "../dates/calendar.ts";
import type { Noun } from "../drafts/versioned.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import type { MetricDraft } from "./draft.ts";
import type { ModelCube } from "../model/model.ts";
import type { PlanOptions } from "./draft-deps.ts";
import { planMetric, type Plan } from "./plan.ts";
import type { MetricPreview, Span } from "../model/metric-preview-result.ts";
import { MOST_COMPARED } from "../model/metric-preview-result.ts";

/** The periods a preview covers, by the client's days. */
interface Periods {
  readonly days: Span;
  readonly months: Span;
}

/** The last 30 completed days and the last 12 completed months, as of today for the client. */
export function previewPeriods(context: Pick<Context, "timezone" | "weekStart" | "now">): Periods {
  const today = todayIn(context.timezone, context.now());
  const thisMonth = startOf(today, "month", context.weekStart);
  return {
    days: { from: addDays(today, -30), to: addDays(today, -1) },
    months: { from: addUnits(thisMonth, -12, "month"), to: addDays(thisMonth, -1) },
  };
}

const Dated = Type.Object({ date: Type.String() });

/** The time dimension the cube's metrics are counted by, when its meta names one it has. */
export function dateOf(cube: ModelCube): string | undefined {
  const name = Value.Check(Dated, cube.meta) ? cube.meta.date : undefined;
  const has = (cube.dimensions ?? []).some((d) => d.name === name && d.type === "time");
  return name !== undefined && has ? `${cube.name}.${name}` : undefined;
}

/** A column as a member's SQL names it, whichever way it writes its cube. */
const bare = (sql: string | undefined): string =>
  (sql ?? "")
    .replace(/\{\w+\}\./g, "")
    .trim()
    .toLowerCase();

/**
 * The existing metrics nearest the new one, nearest first: those its calculation names, else
 * those of its cube that aggregate the same column the same way, else its cube's first metric.
 */
function nearest(plan: Plan, draft: MetricDraft): string[] {
  if (plan.reads.length > 0) {
    return plan.reads;
  }
  const measures = (plan.home.measures ?? []).filter(
    (m) => `${plan.home.name}.${m.name}` !== plan.name,
  );
  const same = measures.filter((m) => m.type === draft.type && bare(m.sql) === bare(draft.sql));
  return (same.length > 0 ? same : measures.slice(0, 1)).map((m) => `${plan.home.name}.${m.name}`);
}

/**
 * Why the person gets no numbers, when their groups wouldn't see what the draft adds: a preview
 * runs with the person's own groups, so drafting is never a way to read data.
 */
export function hiddenFrom(
  context: Pick<Context, "person">,
  visibleTo: readonly string[],
  noun: Noun,
): string | undefined {
  if (policyNamesOf(context.person).some((name) => visibleTo.includes(name))) {
    return undefined;
  }
  const those = visibleTo.length === 1 ? "that group" : "one of those groups";
  return `You can't see this ${noun}'s numbers. It would be for ${visibleTo.join(", ")}, and you aren't in ${those}.`;
}

/** The preview of a drafted metric. `compare` names the metrics to show beside it. */
export async function previewMetric(
  context: Context,
  draft: MetricDraft,
  compare?: readonly string[],
  options?: PlanOptions,
): Promise<MetricPreview> {
  const plan = await planMetric(context, draft, options);
  const { name, visibleTo, warnings } = plan;
  const { description, sql, filter } = draft;
  const shown = {
    name,
    title: draft.title,
    description,
    ...(sql === undefined ? {} : { sql }),
    ...(filter === undefined ? {} : { filter }),
    visibleTo,
    warnings,
  };
  const hidden = hiddenFrom(context, visibleTo, "metric");
  if (hidden !== undefined) {
    return {
      ...shown,
      hidden,
      comparedWith: [],
      total: null,
      byMonth: null,
    };
  }
  return withSavedDraft(context, [plan], async (cube) => {
    const comparedWith = await beside(context, cube, compare ?? nearest(plan, draft), compare);
    const numbers = await previewNumbers(
      context,
      cube,
      { metrics: [name, ...comparedWith] },
      dateOf(plan.home),
    );
    const before = plan.changes ? await numbersNow(context, plan) : undefined;
    return { ...shown, comparedWith, ...numbers, ...(before === undefined ? {} : { before }) };
  });
}

/**
 * The metric a draft changes as the live model has it, over the preview's periods. Undefined
 * when the person's groups can't query it now: a preview shows nobody data they can't query.
 */
async function numbersNow(context: Context, plan: Plan): Promise<MetricPreview["before"]> {
  const visible = await loadMembers(context.cube, policyNamesOf(context.person));
  if (!visible.has(plan.name)) {
    return undefined;
  }
  const now = await previewNumbers(
    context,
    context.cube,
    { metrics: [plan.name] },
    dateOf(plan.home),
  );
  return now.total === null ? undefined : { total: now.total, byMonth: now.byMonth };
}

/**
 * The metrics to show beside the new one. Those Dipper picked are kept only where the person can
 * query them; those the person named are all kept, so Cube refuses one they can't.
 */
async function beside(
  context: Context,
  cube: CubeConnection,
  names: readonly string[],
  asked: readonly string[] | undefined,
): Promise<string[]> {
  if (asked !== undefined) {
    return [...new Set(asked)].slice(0, MOST_COMPARED);
  }
  const visible = await loadMembers(cube, policyNamesOf(context.person));
  return names.filter((name) => visible.has(name)).slice(0, MOST_COMPARED);
}

type TimeDimension = NonNullable<CubeQuery["timeDimensions"]>[number];
export type Numbers = Pick<MetricPreview, "days" | "months" | "total" | "byMonth">;

/** What a preview counts: metrics, over only the rows the segments keep when it names any. */
interface Counted {
  readonly metrics: string[];
  readonly segments?: string[];
}

/** The metrics over the preview's periods, or over all time for a cube with no date. */
export async function previewNumbers(
  context: Context,
  cube: CubeConnection,
  { metrics, segments }: Counted,
  date: string | undefined,
): Promise<Numbers> {
  const measures = { measures: metrics, ...(segments && { segments }) };
  const ask = async (query: CubeQuery) => loadQuery(cube, requestFor(context, query));
  if (date === undefined) {
    return { total: await ask(measures), byMonth: null };
  }
  const { days, months } = previewPeriods(context);
  const over = ({ from, to }: Span): TimeDimension => ({
    dimension: date,
    dateRange: [from, to],
  });
  const [total, byMonth] = await Promise.all([
    ask({ ...measures, timeDimensions: [over(days)] }),
    ask({ ...measures, timeDimensions: [{ ...over(months), granularity: "month" }] }),
  ]);
  return { days, months, total, byMonth };
}
