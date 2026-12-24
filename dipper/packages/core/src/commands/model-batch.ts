// Open-draft resolution and atomic multi-draft publish for interdependent metric, segment, and
// dimension drafts.
import { isDeepStrictEqual } from "node:util";
import type { Context } from "../command.ts";
import { withRepoChange } from "../change-repo.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { planDimension } from "../dimensions/plan.ts";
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
import type { DraftRef, DraftResolver, PlanOptions } from "../metrics/draft-deps.ts";
import { planMetric, planSegment, type Plan } from "../metrics/plan.ts";
import { plannedOf, type Planned, type Publishing } from "../metrics/publish.ts";
import { withoutTerms } from "../metrics/retire.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "../metrics/stored.ts";
import { withCubeDrafts } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";
import { refuseBrokenViews } from "../model/view-check.ts";
import type { Held } from "../repo/lock.ts";
import type { Term } from "../terms/term.ts";

type BatchDraftKind = "metric" | "segment" | "dimension";

export interface BatchDraftItem {
  readonly kind: BatchDraftKind;
  readonly name: string;
  readonly version?: number | undefined;
}

/** A draft read for a publish, which knows its own kind's store, plan, and check. */
export interface LoadedDraft {
  readonly kind: BatchDraftKind;
  readonly name: string;
  readonly kept: Kept<{ readonly title: string }>;
  readonly plan: (options?: PlanOptions) => Promise<Plan>;
  readonly check: (plan: Plan) => CubeQuery;
  /** Throws when the stored draft is no longer the version read. */
  readonly verify: () => Promise<void>;
}

/** What one kind of member draft brings to a publish, alone or with others. */
interface Member<D extends { readonly cube: string; readonly title: string }> {
  readonly publishing: Publishing<D>;
  readonly load: (context: Context, item: Omit<BatchDraftItem, "kind">) => Promise<LoadedDraft>;
  /** Plans the open draft kept by this name. Undefined when there is none. */
  readonly planOpen: (
    context: Context,
    name: string,
    options: PlanOptions,
  ) => Promise<Plan | undefined>;
}

function member<D extends { readonly cube: string; readonly title: string }>(
  kind: BatchDraftKind,
  drafts: Drafts<D>,
  plan: (context: Context, draft: D, options?: PlanOptions) => Promise<Plan>,
  check: (plan: Plan) => CubeQuery,
): Member<D> {
  return {
    publishing: {
      drafts,
      plan: async (context, draft) => plan(context, draft, planOptionsWithDrafts(context)),
      check,
    },
    load: async (context, { name, version }) => {
      const kept = await readDraft(drafts, context, name);
      mustBeVersion(kept, version);
      return {
        kind,
        name,
        kept,
        plan: async (options) => plan(context, kept.definition, options),
        check,
        verify: async () => {
          if (!isVersion(await storeOf(drafts.store(context)).get(name), kept.version)) {
            throw stale(name);
          }
        },
      };
    },
    planOpen: async (context, name, options) => {
      const stored = await drafts.store(context)?.get(name);
      return stored?.draft && plan(context, stored.draft.definition, options);
    },
  };
}

/**
 * Asks for the segment beside the cube's first metric, or failing that its first dimension, so
 * Cube compiles the segment and runs it.
 */
function segmentCheck({ name, home }: Plan): CubeQuery {
  const metric = home.measures?.[0]?.name;
  const dimension = home.dimensions?.[0]?.name;
  const beside =
    metric !== undefined
      ? { measures: [`${home.name}.${metric}`] }
      : dimension !== undefined
        ? { dimensions: [`${home.name}.${dimension}`] }
        : {};
  return { ...beside, segments: [name], limit: 1 };
}

export const MEMBERS = {
  metric: member("metric", METRIC_DRAFTS, planMetric, ({ name }) => ({
    measures: [name],
    limit: 1,
  })),
  segment: member("segment", SEGMENT_DRAFTS, planSegment, segmentCheck),
  dimension: member("dimension", DIMENSION_DRAFTS, planDimension, ({ name }) => ({
    dimensions: [name],
    limit: 1,
  })),
};

type Clear = (context: Context, kept: LoadedDraft["kept"], held: Held) => Promise<boolean>;

const clears =
  <D extends { readonly cube: string; readonly title: string }>(drafts: Drafts<D>): Clear =>
  async (context, kept, held) =>
    clearPublished(drafts, context, kept, held);

/** Removes a published draft, by kind. Apart from MEMBERS, so code that only plans can't write. */
const CLEARS: Readonly<Record<BatchDraftKind, Clear>> = {
  metric: clears(METRIC_DRAFTS),
  segment: clears(SEGMENT_DRAFTS),
  dimension: clears(DIMENSION_DRAFTS),
};

/** Resolves a missing member name against open metric and dimension drafts in this workspace. */
function openDraftResolver(context: Context): DraftResolver {
  const resolve: DraftResolver = async (memberName, state) => {
    for (const kind of ["metric", "dimension"] as const) {
      const options = { ...state, resolveDraft: resolve };
      const plan = await MEMBERS[kind].planOpen(context, memberName, options);
      if (plan !== undefined) {
        return { kind, file: plan.file, text: plan.text, reliesOn: plan.reliesOn };
      }
    }
    return undefined;
  };
  return resolve;
}

export function planOptionsWithDrafts(context: Context): PlanOptions {
  return { resolveDraft: openDraftResolver(context) };
}

const keyOf = (kind: string, name: string): string => `${kind}:${name}`;

export async function loadItem(context: Context, item: BatchDraftItem): Promise<LoadedDraft> {
  return MEMBERS[item.kind].load(context, item);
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
    const plan = await item.plan({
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
  ordered: readonly LoadedDraft[],
  baseEdits?: ReadonlyMap<string, string>,
): Promise<BatchPlan> {
  const edits = new Map<string, string>(baseEdits);
  const entries: { loaded: LoadedDraft; plan: Plan }[] = [];
  const retires = new Map<string, Term>();

  for (const loaded of ordered) {
    const plan = await loaded.plan({ edits });
    edits.set(plan.file, plan.text);
    entries.push({ loaded, plan });
    for (const term of plan.retires) {
      if (!retires.has(term.id)) {
        retires.set(term.id, term);
      }
    }
  }
  return { edits, entries, retires: [...retires.values()] };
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
        await item.verify();
      }
      const again = await planOrderedBatch(ordered);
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
      await CLEARS[item.kind](context, item.kept, held);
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
  const initial = await planOrderedBatch(ordered);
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
        query: item.check(plan),
        done: "published",
      });
    }
  });

  return commitBatch(context, ordered, initial, alsoTerms);
}
