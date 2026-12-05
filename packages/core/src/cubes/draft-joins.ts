// The joins a new cube is drafted with (concept/metrics.md#the-cube), checked as cube.join.add
// checks one: Cube counts each joined key dbt doesn't test and runs a query across each join, from
// a draft the live model never holds.
import type { Context } from "../command.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";
import type { JoinPlan } from "./join.ts";
import { counted, repeats } from "./joined.ts";
import type { CubePlan } from "./plan.ts";

/** Why each join can't be made: a joined key that repeats. None when every key tells rows apart. */
export async function joinRepeats(
  context: Context,
  plan: { readonly joins: readonly JoinPlan[] },
): Promise<string[]> {
  const found: string[] = [];
  // One at a time, so Cube is asked for one draft's counts after another.
  for (const join of plan.joins) {
    const count = await counted(context, join);
    if (count !== undefined && count.rows !== count.values) {
      found.push(repeats(join, count));
    }
  }
  return found;
}

/** Runs a query across each join from the drafted cube's file. Throws when Cube can't. */
export async function runJoins(context: Context, plan: CubePlan): Promise<void> {
  const crossing = plan.joins.flatMap((join) =>
    join.check === undefined
      ? []
      : [{ what: `${join.cube} joined to ${join.to}`, query: join.check }],
  );
  if (crossing.length === 0) {
    return;
  }
  await withCubeDraft(context, plan, async (cube) => {
    for (const check of crossing) {
      await runInCube(context, cube, { ...check, done: "published" });
    }
  });
}
