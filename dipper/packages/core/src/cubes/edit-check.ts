// Has Cube compile a cube's draft and run what it changes (concept/metrics.md#changing-the-model),
// from a draft the live model never holds. A preview and a publish both run it, so a publish that
// skips the preview is checked the same.
import type { Context } from "../command.ts";
import { loadMeta } from "../cube/client.ts";
import { modelGroups } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";
import type { CubeEditPlan } from "./edit-plan.ts";

/** Throws when Cube can't compile the file, or can't run a member the draft adds or changes. */
export async function checkCubeEdit(context: Context, plan: CubeEditPlan): Promise<void> {
  await withSavedDraft(context, [plan], async (cube) => {
    // Reading the member list makes Cube compile the file, when the draft leaves nothing to run.
    try {
      await loadMeta(cube, await modelGroups(context.repoDir), context.signal);
    } catch (error) {
      if (error instanceof CommandError) {
        throw new CommandError(
          error.code,
          `Cube couldn't compile ${plan.file} as drafted, so nothing was published. ${error.message}`,
          { cause: error },
        );
      }
      throw error;
    }
    for (const { what, query } of plan.checks) {
      await runInCube(context, cube, { what, query, done: "published" });
    }
  });
}
