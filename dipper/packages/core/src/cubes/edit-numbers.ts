// The numbers a cube's draft moves (concept/metrics.md#changing-the-model): each metric the draft
// changes, as the live model has it and as the draft makes it, over the same periods. Cube runs
// both with the person's own groups, so a preview shows nobody data their groups can't query.
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMembers, type CubeConnection } from "../cube/client.ts";
import { CommandError } from "../errors.ts";
import { previewNumbers, type Numbers } from "../metrics/preview.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import type { CubeEditPlan } from "./edit-plan.ts";
import type { ChangedNumbers } from "./edit-told.ts";

type Changed = CubeEditPlan["changed"][number];
type Ran = Numbers & { readonly total: NonNullable<Numbers["total"]> };

/** The metrics over the preview's periods, as this connection's model has them. */
async function run(context: Context, cube: CubeConnection, changed: Changed): Promise<Ran> {
  const { total, ...rest } = await previewNumbers(context, cube, changed.metrics, changed.date);
  if (total === null) {
    throw new Error(`Cube gave no numbers for ${changed.metrics.join(", ")}.`);
  }
  return { ...rest, total };
}

/** The metrics as they are now. Null when Cube can't run them, as for a metric the draft mends. */
async function nowOf(context: Context, changed: Changed): Promise<ChangedNumbers["before"]> {
  try {
    const { total, byMonth } = await run(context, context.cube, changed);
    return { total, byMonth };
  } catch (error) {
    if (error instanceof CommandError) {
      return null;
    }
    throw error;
  }
}

/**
 * Each cube's changed metrics before and after, for those the person's groups can query both now
 * and as drafted. Empty when the draft changes no metric the person can query.
 */
export async function editNumbers(context: Context, plan: CubeEditPlan): Promise<ChangedNumbers[]> {
  if (plan.changed.length === 0) {
    return [];
  }
  const groups = policyNamesOf(context.person);
  const now = await loadMembers(context.cube, groups);
  return withSavedDraft(context, [plan], async (cube) => {
    const drafted = await loadMembers(cube, groups);
    const found: ChangedNumbers[] = [];
    // One cube at a time, so Cube is asked for one cube's numbers after another.
    for (const each of plan.changed) {
      const metrics = each.metrics.filter((name) => now.has(name) && drafted.has(name));
      if (metrics.length > 0) {
        const seen = { ...each, metrics };
        const { total, byMonth, ...periods } = await run(context, cube, seen);
        const before = await nowOf(context, seen);
        found.push({ cube: each.cube, metrics, ...periods, before, after: { total, byMonth } });
      }
    }
    return found;
  });
}
