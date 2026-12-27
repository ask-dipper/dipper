// What a new metric would show before anyone publishes it (concept/metrics.md#adding-a-metric):
// its numbers over the last 30 completed days and the last 12 completed months, beside the
// metrics nearest to it. Cube runs it from a draft the live model never holds, with the person's
// own groups, so a preview shows nobody data their groups can't query.
import Type from "typebox";
import { Value } from "typebox/value";
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMembers } from "../cube/client.ts";
import { previewQueries } from "../query/preview.ts";
import type { Noun } from "../drafts/versioned.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import type { MetricDraft } from "./draft.ts";
import type { ModelCube } from "../model/model.ts";
import type { PlanOptions } from "./draft-deps.ts";
import { planMetric, type Plan } from "./plan.ts";
import { MOST_COMPARED, type MetricPreview } from "../model/metric-preview-result.ts";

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
    const groups = policyNamesOf(context.person);
    const { numbers } = previewQueries(context);
    const date = dateOf(plan.home);

    async function published() {
      if (!plan.changes || !(await loadMembers(context.cube, groups)).has(name)) {
        return undefined;
      }
      const { total, byMonth } = await numbers(context.cube, { metrics: [name], date });
      return { total, byMonth };
    }

    // Start both sides, but a draft error takes priority and needn't wait for the live query.
    const pending = Promise.allSettled([published()]);
    // Only automatic suggestions are filtered. Cube must refuse an explicit comparison the person can't query.
    const visible = compare === undefined ? await loadMembers(cube, groups) : undefined;
    const comparedWith = (
      visible === undefined
        ? [...new Set(compare)]
        : nearest(plan, draft).filter((metric) => visible.has(metric))
    ).slice(0, MOST_COMPARED);
    const after = await numbers(cube, { metrics: [name, ...comparedWith], date });
    const [before] = await pending;
    if (before.status === "rejected") {
      throw before.reason;
    }
    return {
      ...shown,
      comparedWith,
      ...after,
      ...(before.value === undefined ? {} : { before: before.value }),
    };
  });
}
