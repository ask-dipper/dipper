// Previewing, adding, and removing a join between cubes (concept/metrics.md#joining-cubes). Each
// is one step: Cube counts the joined key where dbt doesn't test it, runs a query that
// crosses the join from a draft the live model never holds, and only then is the cube's file
// written and committed as the person.
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { findCube, readModel, type Located } from "../model/model.ts";
import { runInCube, writeChecked } from "../model/publish.ts";
import { usesOfBoth } from "../metrics/uses-across.ts";
import { dropJoin } from "../model/write.ts";
import { calendarJoinIsDippers, isCalendar } from "./calendar-file.ts";
import { checkJoinTypes } from "./join-types.ts";
import { planJoin, type JoinAsk, type JoinPlan } from "./join.ts";
import { countKey } from "./key-count.ts";

/** What a join tells whoever asked for it. */
export interface Joined {
  readonly cube: string;
  readonly to: string;
  readonly file: string;
  readonly sql: string;
  readonly warnings: string[];
}

/** A join before it is made, with what tells the joined side's rows apart. */
export interface JoinPreview extends Joined {
  readonly key: {
    readonly column: string;
    readonly tested: boolean;
    /** The joined mart's rows and distinct keys, where Cube counted them. */
    readonly rows?: number;
    readonly values?: number;
  };
}

const told = ({ cube, to, file, sql, warnings }: JoinPlan): Joined => ({
  cube,
  to,
  file,
  sql,
  warnings,
});

/** What Cube counted of the joined side's column, where dbt doesn't test it. */
export async function counted(
  context: Context,
  plan: JoinPlan,
): Promise<{ rows: number; values: number } | undefined> {
  if (plan.types !== undefined) {
    await checkJoinTypes(context, plan.types);
  }
  if (plan.keyCheck === undefined) {
    return undefined;
  }
  const { rows, keys } = await countKey(context, plan.keyCheck);
  return { rows, values: keys };
}

/** Why a key with repeated or missing values can't be joined on. */
export function repeats(plan: JoinPlan, count: { rows: number; values: number }): string {
  const columns = plan.toColumns.join(", ");
  if (plan.toColumns.length > 1) {
    return `The key (${columns}) of ${plan.to} has repeated or missing values: its ${String(count.rows)} rows hold ${String(count.values)} values. The join wasn't added. Choose columns that together identify every row of ${plan.to}.`;
  }
  return `${columns} isn't different on every row of ${plan.to}: its ${String(count.rows)} rows hold ${String(count.values)} values. Joining on it would count ${plan.cube}'s rows more than once, so the join wasn't added. Join on a column that tells ${plan.to}'s rows apart. If each ${plan.cube} row meets many ${plan.to} rows, join ${plan.to} to ${plan.cube} instead: a join starts from the cube with many rows.`;
}

const crossing = (plan: JoinPlan): { what: string; query: CubeQuery } | undefined =>
  plan.check === undefined
    ? undefined
    : { what: `${plan.cube} joined to ${plan.to}`, query: plan.check };

/** The join as it would be, checked by Cube, with nothing written. */
export async function previewJoin(context: Context, ask: JoinAsk): Promise<JoinPreview> {
  const plan = await planJoin(context, ask);
  const count = await counted(context, plan);
  const check = crossing(plan);
  if (check !== undefined) {
    await withCubeDraft(context, plan, async (cube) =>
      runInCube(context, cube, { ...check, done: "changed" }),
    );
  }
  const repeated = count !== undefined && count.rows !== count.values;
  return {
    ...told(plan),
    warnings: repeated ? [repeats(plan, count)] : plan.warnings,
    key: { column: plan.toColumns.join(", "), tested: plan.tested, ...count },
  };
}

/** Adds the join to the cube's file and commits it as the person, once Cube has checked it. */
export async function addJoinTo(context: Context, ask: JoinAsk): Promise<Joined> {
  return writeChecked(context, {
    done: "changed",
    plan: async () => planJoin(context, ask),
    first: async (plan) => {
      const count = await counted(context, plan);
      if (count !== undefined && count.rows !== count.values) {
        throw new CommandError("conflict", repeats(plan, count));
      }
    },
    check: crossing,
    commit: (plan) => ({ message: `Join ${plan.cube} to ${plan.to}`, result: told(plan) }),
  });
}

/** The cubes that reach the cube through joins, or that the cube reaches, itself among them. */
export function reach(model: readonly Located[], from: string, way: "to" | "from"): string[] {
  const seen = new Set([from]);
  for (const name of seen) {
    for (const { cube } of model) {
      const joins = (cube.joins ?? []).map((join) => join.name);
      if (way === "from" && cube.name === name) {
        joins.forEach((joined) => seen.add(joined));
      }
      if (way === "to" && joins.includes(name)) {
        seen.add(cube.name);
      }
    }
  }
  return [...seen];
}

/** A removal of a join worked out and not yet made. */
interface Unjoined {
  readonly file: string;
  readonly text: string;
  readonly check: CubeQuery | undefined;
}

async function planUnjoin(context: Context, name: string, to: string): Promise<Unjoined> {
  const model = await readModel(context.repoDir);
  const home = findCube(model, name);
  if (!(home.cube.joins ?? []).some((join) => join.name === to)) {
    throw new CommandError("not_found", `${name} has no join to ${to}.`);
  }
  if (model.some(({ cube }) => cube.name === to && isCalendar(cube))) {
    throw new CommandError("conflict", calendarJoinIsDippers(name));
  }
  const uses = await usesOfBoth(context, model, {
    left: reach(model, name, "to"),
    right: reach(model, to, "from"),
  });
  if (uses.length > 0) {
    throw new CommandError(
      "conflict",
      `The join from ${name} to ${to} is used by ${uses.join(", ")}, which read both sides of it together. A join can be removed only while nothing does, so nothing that reads it breaks. Take it out of those first.`,
    );
  }
  const [measure] = home.cube.measures ?? [];
  return {
    file: home.file,
    text: dropJoin(home.text, name, to),
    check: measure === undefined ? undefined : { measures: [`${name}.${measure.name}`], limit: 1 },
  };
}

/** Takes the join out of the cube's file and commits it as the person, once Cube has run it. */
export async function removeJoin(
  context: Context,
  name: string,
  to: string,
): Promise<{ cube: string; to: string; file: string }> {
  return writeChecked(context, {
    done: "removed",
    plan: async () => planUnjoin(context, name, to),
    check: ({ check }) =>
      check === undefined ? undefined : { what: `${name} without its join to ${to}`, query: check },
    commit: ({ file }) => ({
      message: `Remove the join from ${name} to ${to}`,
      result: { cube: name, to, file },
    }),
  });
}
