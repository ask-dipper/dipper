// What a new cube would show before anyone publishes it (concept/metrics.md#adding-a-cube): its
// file, who would see each member, and its metrics' numbers. Cube runs it from a draft the live
// model never holds, with the person's own groups, so a preview shows nobody data their groups
// wouldn't query once the cube is there.
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import { hiddenFrom } from "../metrics/preview.ts";
import { previewQueries } from "../query/preview.ts";
import type { CubeDraft } from "./draft.ts";
import { planCube, type CubePlan } from "./plan.ts";
import type { CubePreview } from "../model/cube-preview-result.ts";
import { repeatsOf, type LookupCount } from "./lookup-plan.ts";
import { countKey } from "./key-count.ts";
import { joinRepeats, runJoins } from "./join.ts";

/** What every command tells a cube's author of the plan. */
export function plannedOf(
  plan: CubePlan,
): Pick<CubePreview, "name" | "file" | "table" | "definition" | "members" | "key" | "warnings"> {
  const { name, file, table, text, members, key, warnings } = plan;
  return {
    name,
    file,
    table,
    definition: text,
    members,
    key: { column: key.column, tested: key.tested },
    warnings,
  };
}

/** Why each lookup Cube counted would count rows twice. None when each tells its rows apart. */
export async function lookupRepeats(
  context: Context,
  counts: readonly LookupCount[],
): Promise<string[]> {
  const repeated: string[] = [];
  // One at a time, so Cube is asked for one draft's counts after another.
  for (const count of counts) {
    const counted = await countKey(context, count);
    if (counted.rows !== counted.keys) {
      repeated.push(repeatsOf(count, counted));
    }
  }
  return repeated;
}

/** The preview of a drafted cube. */
export async function previewCube(context: Context, draft: CubeDraft): Promise<CubePreview> {
  const plan = await planCube(context, draft);
  const shown = {
    ...plannedOf(plan),
    title: draft.title,
    description: draft.description,
    mart: draft.mart,
  };
  const hidden = hiddenFrom(context, draft.groups, "cube");
  if (hidden !== undefined) {
    return { ...shown, hidden, total: null, byMonth: null };
  }
  const mine = policyNamesOf(context.person);
  const metrics = plan.members
    .filter(({ kind, visibleTo }) => kind === "metric" && visibleTo.some((g) => mine.includes(g)))
    .map(({ name }) => name);
  const keyCount = plan.keyCheck === undefined ? undefined : await countKey(context, plan.keyCheck);
  const repeated = [
    ...(await lookupRepeats(context, plan.lookupCounts)),
    ...(await joinRepeats(context, plan)),
  ];
  await runJoins(context, plan);
  const numbers =
    metrics.length === 0
      ? { total: null, byMonth: null }
      : await withSavedDraft(context, [plan], async (cube) =>
          previewQueries(context).numbers(cube, { metrics, date: plan.date }),
        );
  return {
    ...shown,
    warnings: [...repeated, ...shown.warnings],
    ...(keyCount === undefined ? {} : { keyCount }),
    ...numbers,
  };
}
