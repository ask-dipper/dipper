// Open-draft resolution and atomic multi-draft publish for interdependent metric, segment, and
// dimension drafts.
import { isDeepStrictEqual } from "node:util";
import type { Context } from "../command.ts";
import { withRepoChange } from "../change-repo.ts";
import type { CubeQuery } from "../cube/schema.ts";
import type { DimensionDraft } from "../dimensions/draft.ts";
import { planDimension, type DimensionPlan } from "../dimensions/plan.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import { isVersion, stale, storeOf } from "../drafts/store.ts";
import {
  clearPublished,
  mustBeVersion,
  readDraft,
  type Drafts,
  type Kept,
} from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import type { MetricDraft } from "../metrics/draft.ts";
import type { DraftRef, DraftResolver, PlanOptions, PlanState } from "../metrics/draft-deps.ts";
import { planMetric, planSegment, type Plan } from "../metrics/plan.ts";
import { plannedOf, type Planned } from "../metrics/publish.ts";
import { withoutTerms } from "../metrics/retire.ts";
import type { SegmentDraft } from "../metrics/segment-draft.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "../metrics/stored.ts";
import { withCubeDrafts } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";
import { refuseBrokenViews } from "../model/view-check.ts";
import type { Term } from "../terms/term.ts";

type BatchDraftKind = "metric" | "segment" | "dimension";

export interface BatchDraftItem {
  readonly kind: BatchDraftKind;
  readonly name: string;
  readonly version?: number | undefined;
}

/** Resolves a missing member name against open metric and dimension drafts in this workspace. */
function openDraftResolver(context: Context): DraftResolver {
  const resolve: DraftResolver = async (memberName: string, state: PlanState) => {
    const metricStore = METRIC_DRAFTS.store(context);
    if (metricStore !== undefined) {
      const { draft } = await metricStore.get(memberName);
      if (draft !== undefined) {
        const plan = await planMetric(context, draft.definition, {
          ...state,
          resolveDraft: resolve,
        });
        return { kind: "metric", file: plan.file, text: plan.text, reliesOn: plan.reliesOn };
      }
    }
    const dimStore = DIMENSION_DRAFTS.store(context);
    if (dimStore !== undefined) {
      const { draft } = await dimStore.get(memberName);
      if (draft !== undefined) {
        const plan = await planDimension(context, draft.definition, {
          ...state,
          resolveDraft: resolve,
        });
        return { kind: "dimension", file: plan.file, text: plan.text, reliesOn: plan.reliesOn };
      }
    }
    return undefined;
  };
  return resolve;
}

export function planOptionsWithDrafts(context: Context): PlanOptions {
  return { resolveDraft: openDraftResolver(context) };
}

export async function planMetricWithDrafts(context: Context, draft: MetricDraft): Promise<Plan> {
  return planMetric(context, draft, planOptionsWithDrafts(context));
}

export async function planSegmentWithDrafts(context: Context, draft: SegmentDraft): Promise<Plan> {
  return planSegment(context, draft, planOptionsWithDrafts(context));
}

export async function planDimensionWithDrafts(
  context: Context,
  draft: DimensionDraft,
): Promise<DimensionPlan> {
  return planDimension(context, draft, planOptionsWithDrafts(context));
}

export type LoadedDraft =
  | {
      readonly kind: "metric";
      readonly name: string;
      readonly kept: Kept<MetricDraft>;
      readonly drafts: Drafts<MetricDraft>;
    }
  | {
      readonly kind: "segment";
      readonly name: string;
      readonly kept: Kept<SegmentDraft>;
      readonly drafts: Drafts<SegmentDraft>;
    }
  | {
      readonly kind: "dimension";
      readonly name: string;
      readonly kept: Kept<DimensionDraft>;
      readonly drafts: Drafts<DimensionDraft>;
    };

const keyOf = (kind: string, name: string): string => `${kind}:${name}`;

export async function loadItem(context: Context, item: BatchDraftItem): Promise<LoadedDraft> {
  if (item.kind === "metric") {
    const kept = await readDraft(METRIC_DRAFTS, context, item.name);
    mustBeVersion(kept, item.version);
    return { kind: "metric", name: item.name, kept, drafts: METRIC_DRAFTS };
  }
  if (item.kind === "segment") {
    const kept = await readDraft(SEGMENT_DRAFTS, context, item.name);
    mustBeVersion(kept, item.version);
    return { kind: "segment", name: item.name, kept, drafts: SEGMENT_DRAFTS };
  }
  const kept = await readDraft(DIMENSION_DRAFTS, context, item.name);
  mustBeVersion(kept, item.version);
  return { kind: "dimension", name: item.name, kept, drafts: DIMENSION_DRAFTS };
}

async function planOne(
  context: Context,
  loaded: LoadedDraft,
  options?: PlanOptions,
): Promise<Plan> {
  if (loaded.kind === "metric") {
    return planMetric(context, loaded.kept.definition, options);
  }
  if (loaded.kind === "segment") {
    return planSegment(context, loaded.kept.definition, options);
  }
  return planDimension(context, loaded.kept.definition, options);
}

function segmentCheckQuery(plan: Plan): CubeQuery {
  const metric = (plan.home.measures ?? [])[0]?.name;
  const dimension = (plan.home.dimensions ?? [])[0]?.name;
  const beside =
    metric !== undefined
      ? { measures: [`${plan.home.name}.${metric}`] }
      : dimension !== undefined
        ? { dimensions: [`${plan.home.name}.${dimension}`] }
        : {};
  return { ...beside, segments: [plan.name], limit: 1 };
}

function checkQueryOf(loaded: LoadedDraft, plan: Plan): CubeQuery {
  if (loaded.kind === "metric") {
    return { measures: [plan.name], limit: 1 };
  }
  if (loaded.kind === "dimension") {
    return { dimensions: [plan.name], limit: 1 };
  }
  return segmentCheckQuery(plan);
}

async function collectDependencyMap(
  context: Context,
  loaded: readonly LoadedDraft[],
  options?: { readonly includeDeps?: boolean; readonly edits?: ReadonlyMap<string, string> },
): Promise<{
  readonly included: Map<string, LoadedDraft>;
  readonly depsOf: Map<string, readonly DraftRef[]>;
}> {
  const included = new Map(loaded.map((item) => [keyOf(item.kind, item.name), item]));
  const depsOf = new Map<string, readonly DraftRef[]>();
  const resolver = openDraftResolver(context);
  const queue = [...loaded];
  for (const item of queue) {
    const plan = await planOne(context, item, {
      resolveDraft: resolver,
      ...(options?.edits === undefined ? {} : { edits: new Map(options.edits) }),
    });
    for (const dep of plan.reliesOn) {
      const depKey = keyOf(dep.kind, dep.name);
      if (included.has(depKey)) {
        continue;
      }
      if (options?.includeDeps === true) {
        const extra = await loadItem(context, { kind: dep.kind, name: dep.name });
        included.set(depKey, extra);
        queue.push(extra);
        continue;
      }
      throw new CommandError(
        "conflict",
        `${item.name} relies on unpublished draft ${dep.kind} ${dep.name}, which isn't in this publish. Include it in drafts.`,
      );
    }
    depsOf.set(keyOf(item.kind, item.name), plan.reliesOn);
  }
  return { included, depsOf };
}

function sortDependencies(
  included: ReadonlyMap<string, LoadedDraft>,
  depsOf: ReadonlyMap<string, readonly DraftRef[]>,
): LoadedDraft[] {
  const ordered: LoadedDraft[] = [];
  const placed = new Set<string>();
  const visiting = new Set<string>();
  const visit = (item: LoadedDraft): void => {
    const key = keyOf(item.kind, item.name);
    if (placed.has(key)) {
      return;
    }
    if (visiting.has(key)) {
      throw new CommandError("invalid_input", `Drafts form a cycle through ${item.name}.`);
    }
    visiting.add(key);
    for (const dep of depsOf.get(key) ?? []) {
      const depItem = included.get(keyOf(dep.kind, dep.name));
      if (depItem !== undefined) {
        visit(depItem);
      }
    }
    visiting.delete(key);
    placed.add(key);
    ordered.push(item);
  };
  for (const item of included.values()) {
    visit(item);
  }
  return ordered;
}

export async function orderByDeps(
  context: Context,
  loaded: readonly LoadedDraft[],
  options?: { readonly includeDeps?: boolean; readonly edits?: ReadonlyMap<string, string> },
): Promise<LoadedDraft[]> {
  const { included, depsOf } = await collectDependencyMap(context, loaded, options);
  return sortDependencies(included, depsOf);
}

interface BatchPlan {
  readonly edits: Map<string, string>;
  readonly entries: { readonly loaded: LoadedDraft; readonly plan: Plan }[];
  readonly retires: Term[];
}

export async function planOrderedBatch(
  context: Context,
  ordered: readonly LoadedDraft[],
  baseEdits?: ReadonlyMap<string, string>,
): Promise<BatchPlan> {
  const edits = new Map<string, string>(baseEdits);
  const entries: { loaded: LoadedDraft; plan: Plan }[] = [];
  const seenTerms = new Set<string>();
  const retires: Term[] = [];

  for (const loaded of ordered) {
    const plan = await planOne(context, loaded, { edits });
    edits.set(plan.file, plan.text);
    entries.push({ loaded, plan });
    for (const term of plan.retires) {
      if (!seenTerms.has(term.id)) {
        seenTerms.add(term.id);
        retires.push(term);
      }
    }
  }
  return { edits, entries, retires };
}

function batchCommitMessage(entries: readonly { loaded: LoadedDraft; plan: Plan }[]): string {
  const parts = entries.map(({ loaded, plan }) => {
    const verb = plan.changes ? "Change" : "Add";
    return `${verb} ${loaded.kind} "${loaded.kept.definition.title}"`;
  });
  return parts.length <= 3
    ? parts.join("; ")
    : `Publish ${String(parts.length)} drafts: ${parts.slice(0, 2).join(", ")} and ${String(parts.length - 2)} more`;
}

async function verifyVersion(context: Context, item: LoadedDraft): Promise<void> {
  const current =
    item.kind === "metric"
      ? await storeOf(item.drafts.store(context)).get(item.name)
      : item.kind === "segment"
        ? await storeOf(item.drafts.store(context)).get(item.name)
        : await storeOf(item.drafts.store(context)).get(item.name);
  if (!isVersion(current, item.kept.version)) {
    throw stale(item.name);
  }
}

async function clearLoaded(
  context: Context,
  item: LoadedDraft,
  held: Parameters<typeof clearPublished>[3],
): Promise<void> {
  if (item.kind === "metric") {
    await clearPublished(item.drafts, context, item.kept, held);
  } else if (item.kind === "segment") {
    await clearPublished(item.drafts, context, item.kept, held);
  } else {
    await clearPublished(item.drafts, context, item.kept, held);
  }
}

async function commitBatch(
  context: Context,
  ordered: readonly LoadedDraft[],
  initial: BatchPlan,
  alsoTerms: Awaited<ReturnType<typeof withoutTerms>>,
): Promise<{ published: Planned[] }> {
  const [firstFile, firstText] = [...initial.edits.entries()][0] ?? [];
  if (firstFile === undefined || firstText === undefined) {
    throw new CommandError("invalid_input", "No drafts to publish.");
  }
  return withRepoChange(context, async (change, held) => {
    const result = await change(firstFile, async () => {
      for (const item of ordered) {
        await verifyVersion(context, item);
      }
      const again = await planOrderedBatch(context, ordered);
      const againTerms = await withoutTerms(context, again.retires);
      if (
        !isDeepStrictEqual([...again.edits.entries()], [...initial.edits.entries()]) ||
        !isDeepStrictEqual(againTerms, alsoTerms)
      ) {
        throw new CommandError(
          "conflict",
          "The model changed while Cube was checking it, so nothing was published. Try again.",
        );
      }
      const restModelFiles = [...again.edits.entries()]
        .slice(1)
        .map(([file, text]) => ({ file, text }));
      return {
        text: again.edits.get(firstFile),
        also: [...restModelFiles, ...againTerms],
        message: batchCommitMessage(again.entries),
        result: { published: again.entries.map(({ plan }) => plannedOf(plan)) },
      };
    });
    for (const item of ordered) {
      await clearLoaded(context, item, held);
    }
    return result;
  });
}

/**
 * Checks a set of related metric, segment, and dimension drafts together in Cube, then writes all
 * changed files and removes all published drafts in a single commit.
 */
export async function publishDraftBatch(
  context: Context,
  items: readonly BatchDraftItem[],
): Promise<{ published: Planned[] }> {
  const seen = new Set<string>();
  for (const item of items) {
    const key = keyOf(item.kind, item.name);
    if (seen.has(key)) {
      throw new CommandError(
        "invalid_input",
        `Duplicate draft ${item.kind} ${item.name} in drafts.`,
      );
    }
    seen.add(key);
  }

  const loaded = await Promise.all(items.map(async (item) => loadItem(context, item)));
  const ordered = await orderByDeps(context, loaded);
  const initial = await planOrderedBatch(context, ordered);
  const alsoTerms = await withoutTerms(context, initial.retires);

  await refuseBrokenViews(
    context.repoDir,
    new Map([...initial.edits, ...alsoTerms.map(({ file, text }) => [file, text] as const)]),
  );

  const draftFiles = [...initial.edits.entries()].map(([file, text]) => ({ file, text }));
  await withCubeDrafts(context, draftFiles, async (cube) => {
    for (const { loaded: item, plan } of initial.entries) {
      await runInCube(context, cube, {
        what: plan.name,
        query: checkQueryOf(item, plan),
        done: "published",
      });
    }
  });

  return commitBatch(context, ordered, initial, alsoTerms);
}
