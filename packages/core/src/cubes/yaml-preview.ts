// Cube runtime verification and preview numbers for Cube YAML authoring: runs joins, added or
// changed dimensions and segments, runnable cube members, and calendar joins against Cube via
// withCubeDraft, and returns caller-scoped numbers (with live beforeNumbers when comparable).
import type { Context } from "../command.ts";
import { loadMembers, type CubeConnection } from "../cube/client.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { dateOf, hiddenFrom, previewNumbers } from "../metrics/preview.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { runnableMemberOf, runnableMembersOf, type ModelCube } from "../model/model.ts";
import { runInCube } from "../model/publish.ts";
import { CALENDAR } from "./calendar-file.ts";
import { joinRepeats } from "./draft-joins.ts";
import { countKey } from "./key-count.ts";
import { lookupRepeats } from "./preview.ts";
import type { CubeYamlDraft } from "./yaml-draft.ts";
import { planCubeYaml, type CubeYamlPlan } from "./yaml-plan.ts";
import type { CubeYamlPreviewResult } from "./yaml-preview-result.ts";

/** Extracts the shared planned response fields returned by draft save, preview, and publish. */
export function plannedResultOf(
  plan: CubeYamlPlan,
): Omit<
  CubeYamlPreviewResult,
  | "kind"
  | "before"
  | "keyCount"
  | "metrics"
  | "hidden"
  | "days"
  | "months"
  | "total"
  | "byMonth"
  | "beforeNumbers"
  | "version"
> {
  return {
    name: plan.name,
    title: plan.title,
    file: plan.file,
    changes: plan.changes,
    drifted: plan.drifted,
    definition: plan.text,
    summary: plan.summary,
    audience: plan.audience,
    uses: [...plan.uses],
    retires: plan.retires.map(({ id, title }) => ({ id, title })),
    warnings: [...plan.warnings],
    ...(plan.key === undefined ? {} : { key: plan.key }),
  };
}

function primaryCubeCheck(
  plan: CubeYamlPlan,
): { readonly what: string; readonly query: CubeQuery } | undefined {
  const across = plan.onCalendar ? [`${CALENDAR}.is_weekend`] : [];
  const measures = runnableMembersOf(plan.after, "measures");
  if (measures.length > 0) {
    return {
      what: measures.join(", "),
      query: { measures, ...(across.length > 0 ? { dimensions: across } : {}), limit: 1 },
    };
  }
  const dimensions = runnableMembersOf(plan.after, "dimensions");
  return dimensions.length === 0
    ? undefined
    : { what: dimensions.join(", "), query: { dimensions: [...dimensions, ...across], limit: 1 } };
}

async function runDimensionAndSegmentChecks(
  context: Context,
  cube: CubeConnection,
  plan: CubeYamlPlan,
): Promise<void> {
  const touchedDims = new Set([
    ...plan.summary.dimensions.added,
    ...plan.summary.dimensions.changed,
  ]);
  const dims = (plan.after.dimensions ?? [])
    .filter((d) => touchedDims.has(d.name) && d.public !== false && d.primary_key !== true)
    .map((d) => `${plan.name}.${d.name}`);
  if (dims.length > 0) {
    await runInCube(context, cube, {
      what: dims.join(", "),
      query: { dimensions: dims, limit: 1 },
      done: "published",
    });
  }
  const over = runnableMemberOf(plan.after);
  if (over === undefined) {
    return;
  }
  for (const seg of [...plan.summary.segments.added, ...plan.summary.segments.changed]) {
    const full = `${plan.name}.${seg}`;
    await runInCube(context, cube, {
      what: full,
      query: { ...over, segments: [full], limit: 1 },
      done: "published",
    });
  }
}

/** Runs all Cube compilation and execution sanity checks inside one draft overlay. */
export async function verifyCubeYamlInCube(context: Context, plan: CubeYamlPlan): Promise<void> {
  const primary = primaryCubeCheck(plan);
  await withCubeDraft(context, plan, async (cube) => {
    for (const join of plan.joinPlans) {
      if (join.check !== undefined) {
        await runInCube(context, cube, {
          what: `${join.cube} joined to ${join.to}`,
          query: join.check,
          done: "published",
        });
      }
    }
    await runDimensionAndSegmentChecks(context, cube, plan);
    if (primary !== undefined) {
      await runInCube(context, cube, { ...primary, done: "published" });
    }
  });
}

function previewedMetricsOf(plan: CubeYamlPlan): {
  readonly name: string;
  readonly title: string;
  readonly visibleTo: string[];
}[] {
  const measuresByName = new Map((plan.after.measures ?? []).map((m) => [m.name, m]));
  const audienceByName = new Map(plan.audience.members.map((m) => [m.name, m.after]));
  return plan.calculationChanged.map((fullName) => {
    const short = fullName.slice(plan.name.length + 1);
    const measure = measuresByName.get(short);
    return {
      name: fullName,
      title: measure?.title ?? short,
      visibleTo: audienceByName.get(fullName) ?? [...plan.audience.groups],
    };
  });
}

async function liveBeforeNumbers(
  context: Context,
  before: ModelCube | undefined,
  after: ModelCube,
  visibleNames: readonly string[],
): Promise<CubeYamlPreviewResult["beforeNumbers"]> {
  const beforeDate = before === undefined ? undefined : dateOf(before);
  if (before === undefined || beforeDate !== dateOf(after)) {
    return undefined;
  }
  const live = await loadMembers(context.cube, context.person.groups);
  const existing = visibleNames.filter((name) => live.has(name));
  if (existing.length === 0) {
    return undefined;
  }
  const numbers = await previewNumbers(context, context.cube, existing, beforeDate);
  return { total: numbers.total, byMonth: numbers.byMonth };
}

async function runRepeatCounts(
  context: Context,
  plan: CubeYamlPlan,
): Promise<{
  readonly keyCount: { readonly rows: number; readonly keys: number } | undefined;
  readonly repeated: readonly string[];
}> {
  const keyCount = plan.keyCheck === undefined ? undefined : await countKey(context, plan.keyCheck);
  const repeated = [
    ...(await lookupRepeats(context, plan.lookupCounts)),
    ...(await joinRepeats(context, { joins: plan.joinPlans })),
  ];
  if (keyCount !== undefined && keyCount.rows !== keyCount.keys) {
    repeated.unshift(
      `${plan.key?.column ?? "key"} isn't different on every row: its ${String(keyCount.rows)} rows hold ${String(keyCount.keys)} values.`,
    );
  }
  return { keyCount, repeated };
}

/** Runs Cube verification, repeat counts, and caller-scoped preview numbers for a Cube YAML draft. */
export async function previewCubeYaml(
  context: Context,
  draft: CubeYamlDraft,
): Promise<Omit<CubeYamlPreviewResult, "version">> {
  const plan = await planCubeYaml(context, draft, { strictDrift: false });
  const { keyCount, repeated } = await runRepeatCounts(context, plan);
  await verifyCubeYamlInCube(context, plan);
  const metrics = previewedMetricsOf(plan);
  const mine = context.person.groups;
  const visibleNames = metrics
    .filter(({ visibleTo }) => visibleTo.some((group) => mine.includes(group)))
    .map(({ name }) => name);
  const hidden =
    metrics.length > 0 && visibleNames.length === 0
      ? hiddenFrom(context, [...new Set(metrics.flatMap((m) => m.visibleTo))], "cube")
      : undefined;
  const numbers =
    visibleNames.length === 0
      ? { total: null, byMonth: null }
      : await withCubeDraft(context, plan, async (cube) =>
          previewNumbers(context, cube, visibleNames, dateOf(plan.after)),
        );
  const beforeNumbers =
    visibleNames.length === 0
      ? undefined
      : await liveBeforeNumbers(context, plan.before, plan.after, visibleNames);
  return {
    kind: "cube.yaml",
    ...plannedResultOf(plan),
    warnings: [...repeated, ...plan.warnings],
    ...(plan.beforeText === undefined ? {} : { before: plan.beforeText }),
    ...(keyCount === undefined ? {} : { keyCount }),
    metrics,
    ...(hidden === undefined ? {} : { hidden }),
    ...numbers,
    ...(beforeNumbers === undefined ? {} : { beforeNumbers }),
  };
}
