// Has Cube run every field of each view a draft adds or changes
// (concept/metrics.md#managing-cube-views), from a draft the live model never holds. A preview and
// a publish both run it, so a publish that skips the preview is checked the same.
import type { Context } from "../command.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";
import type { ViewEditPlan } from "./view-edit-plan.ts";

/** Throws when Cube can't run a field of a view the draft adds or changes. */
export async function checkViewEdit(context: Context, plan: ViewEditPlan): Promise<void> {
  await withSavedDraft(context, [plan], async (cube) => {
    for (const { what, query } of plan.checks) {
      await runInCube(context, cube, { what, query, done: "published" });
    }
  });
}
