// Preview, add and remove joins (concept/metrics.md#joining-cubes). Check warehouse types,
// count untested keys and run the planned queries in a private Cube draft.
import { GEOGRAPHIES } from "@dipper/contracts";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { optionalMarts } from "../model/warehouse.ts";
import type { Mart } from "../marts/dbt.ts";
import { withCubeDraft, type DraftFile } from "../model/cube-draft.ts";
import { cubesIn, findCube, readModel, type Located } from "../model/model.ts";
import { runInCube, writeChecked } from "../model/publish.ts";
import { refuseUsedJoin } from "../model-uses.ts";
import { listMember } from "../model/member-edit.ts";
import { dropJoin, addMember } from "../model/write.ts";
import { readTablesNamed } from "../warehouse/tables.ts";
import { calendarJoinIsDippers, isCalendar } from "./calendar-file.ts";
import { isGeography, missingGeoCube } from "../geo/geo-file.ts";
import { countKey } from "./key-count.ts";
import { matchCounts, removeMatching } from "./location-join.ts";
import { suggestLocation } from "./location-fields.ts";
import { planJoinIn, type JoinPlan, type JoinTypes } from "./join-plan.ts";
import type { Joined, JoinInput, JoinPreview, USLocation } from "./join-schema.ts";
import { columnsOf } from "../model/reads.ts";

/** A removal of a join worked out and not yet made. */
interface Unjoined {
  readonly file: string;
  readonly text: string;
  readonly check: CubeQuery | undefined;
}

function tablePart(part: string, snowflake: boolean): string {
  const quoted = /^"((?:[^"]|"")*)"$/u.exec(part)?.[1]?.replaceAll('""', '"');
  return snowflake ? (quoted ?? part.toUpperCase()) : (quoted ?? part).toLowerCase();
}

/** Use the actual tables bound to the cubes, not dbt's optional column type hints. */
async function typesOf(context: Context, table: string): Promise<Map<string, string>> {
  const snowflake = context.cube.warehouse === "snowflake";
  const parts = table.split(".").map((part) => tablePart(part, snowflake));
  const name = parts.at(-1) ?? "";
  const database = snowflake && parts.length === 3 ? parts[0] : undefined;
  const found = await readTablesNamed(context, name, database);
  const [matched, ...others] = found.filter(({ catalog, schema, name: candidate }) =>
    [catalog, schema, candidate]
      .slice(-parts.length)
      .every((part, index) => (snowflake ? part : part.toLowerCase()) === parts[index]),
  );
  if (matched === undefined || others.length > 0) {
    throw new CommandError("conflict", `Cube could not identify the warehouse table ${table}.`);
  }
  return new Map(
    Object.entries(matched.columns).map(([column, type]) => [
      snowflake ? column : column.toLowerCase(),
      type,
    ]),
  );
}

/** Mixed types can make distinct target keys equal after the warehouse coerces them. */
async function checkJoinTypes(context: Context, { from, to, pairs }: JoinTypes): Promise<void> {
  const sources = await typesOf(context, from);
  const targets = from === to ? sources : await typesOf(context, to);
  const snowflake = context.cube.warehouse === "snowflake";
  for (const { column, toColumn } of pairs) {
    const source = sources.get(tablePart(column, snowflake)) ?? "";
    const target = targets.get(tablePart(toColumn, snowflake)) ?? "";
    if (source === "" || source !== target) {
      throw new CommandError(
        "conflict",
        `Composite join columns must have the same warehouse type. ${from}.${column} is ${source === "" ? "unknown" : source}; ${to}.${toColumn} is ${target === "" ? "unknown" : target}. Make the types match in the dbt model, with dbt.draft, or join on one column.`,
      );
    }
  }
}

/** Build a new starter model's orders cube with the same reference SQL and access checks as
 * cube.join.add. Only for initial generation, before the repo has a live Cube. */
export async function starterMetroJoin(
  repoDir: string,
  location: Required<Pick<USLocation, "city" | "state" | "country">> & USLocation,
): Promise<DraftFile> {
  const [model, marts] = await Promise.all([readModel(repoDir), optionalMarts(repoDir)]);
  const cube = "orders";
  let home = findCube(model, cube);
  for (const to of Object.keys(GEOGRAPHIES)) {
    const { file, text } = planJoinIn(
      "duckdb",
      { model: [...model.filter((m) => m.cube.name !== cube), home], marts },
      {
        cube,
        to,
        us_location:
          to === "geo_cities"
            ? { city: location.city, state: location.state, country: location.country }
            : location,
      },
    );
    home = findCube(cubesIn(file, text), cube);
  }
  return { file: home.file, text: home.text };
}

function propose(ask: JoinInput, model: readonly Located[], marts: readonly Mart[]) {
  if (
    !isGeography(ask.to) ||
    ask.column !== undefined ||
    ask.to_column !== undefined ||
    ask.columns ||
    ask.us_location
  ) {
    return undefined;
  }
  const { cube } = findCube(model, ask.cube);
  return suggestLocation(cube, columnsOf(cube, marts), ask.to);
}

async function installableReference(context: Context, model: readonly Located[], ask: JoinInput) {
  return isGeography(ask.to) &&
    (ask.us_location !== undefined || ask.to_column?.toLowerCase() === GEOGRAPHIES[ask.to].key)
    ? missingGeoCube(context.repoDir, model, ask.to)
    : undefined;
}

/** The join as planned from the client repo. Throws when it can't be made. */
async function planJoin(context: Context, input: JoinInput, preview = false): Promise<JoinPlan> {
  const [model, marts] = await Promise.all([
    readModel(context.repoDir, context.modelEdits),
    optionalMarts(context.repoDir),
  ]);
  const suggested = preview ? propose(input, model, marts) : undefined;
  const ask = suggested ? { ...input, us_location: suggested } : input;
  const reference = await installableReference(context, model, ask);
  const installed = reference === undefined ? [] : cubesIn(reference.file, reference.text);
  const planned = planJoinIn(
    context.cube.warehouse,
    { model: [...model, ...installed], marts },
    ask,
  );
  const plan = suggested ? { ...planned, suggested } : planned;
  if (reference === undefined) {
    return plan;
  }
  const label = ask.to === "geo" ? "US metro" : ask.to;
  return {
    ...plan,
    also: [reference],
    warnings: [...plan.warnings, `Adding this join also installs the ${label} reference cube.`],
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
async function counted(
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

/** Why a counted key can't be joined on: it has repeated or missing values. Nothing when it can. */
function repeats(
  plan: JoinPlan,
  count: { rows: number; values: number } | undefined,
): string | undefined {
  if (count === undefined || count.rows === count.values) {
    return undefined;
  }
  const columns = plan.toColumns.join(", ");
  if (plan.toColumns.length > 1) {
    return `The key (${columns}) of ${plan.to} has repeated or missing values: its ${String(count.rows)} rows hold ${String(count.values)} values. The join wasn't added. Choose columns that together identify every row of ${plan.to}.`;
  }
  return `${columns} isn't different on every row of ${plan.to}: its ${String(count.rows)} rows hold ${String(count.values)} values. Joining on it would count ${plan.cube}'s rows more than once, so the join wasn't added. Join on a column that tells ${plan.to}'s rows apart. If each ${plan.cube} row meets many ${plan.to} rows, join ${plan.to} to ${plan.cube} instead: a join starts from the cube with many rows.`;
}

/** Why the cube's own side can't be one-to-one, once Cube has counted what a person recorded. */
async function ownRepeats(context: Context, { cube, ownKey }: JoinPlan) {
  if (ownKey === undefined) {
    return undefined;
  }
  const { rows, keys } = await countKey(context, ownKey.check);
  return rows === keys
    ? undefined
    : `${ownKey.columns.join(", ")} was recorded as unique in ${cube}, but its ${String(rows)} rows with a value hold ${String(keys)} values, so the join can't be one-to-one and wasn't added. Join many-to-one, and correct the record with cube.review and unique false.`;
}

/** What Cube counted of the join's keys, and why it can't be made when one of them repeats. */
async function keysOf(context: Context, plan: JoinPlan) {
  const count = await counted(context, plan);
  return { count, repeated: repeats(plan, count) ?? (await ownRepeats(context, plan)) };
}

const crossing = (plan: JoinPlan): { what: string; query: CubeQuery } | undefined =>
  plan.check === undefined
    ? undefined
    : { what: `${plan.cube} joined to ${plan.to}`, query: plan.check };

function previewText(plan: JoinPlan) {
  if (plan.previewCount !== true) {
    return plan.text;
  }
  const name = "dipper_preview_rows";
  const place = { cube: plan.cube, list: "measures" } as const;
  const text = addMember(plan.text, place, { name, type: "count" });
  return listMember(text, findCube(cubesIn(plan.file, plan.text), plan.cube).cube, name);
}

/** The join as it would be, checked by Cube, with nothing written. */
export async function previewJoin(context: Context, ask: JoinInput): Promise<JoinPreview> {
  const plan = await planJoin(context, ask, true);
  const { count, repeated } = await keysOf(context, plan);
  const check = crossing(plan);
  let coverage: JoinPreview["coverage"];
  if (check !== undefined) {
    coverage = await withCubeDraft(
      context,
      { ...plan, text: previewText(plan), ...(plan.also ? { beside: plan.also } : {}) },
      async (cube) => {
        await runInCube(context, cube, { ...check, done: "changed" });
        return plan.coverageMeasure === undefined
          ? undefined
          : matchCounts(
              context,
              cube,
              plan.cube,
              plan.coverageMeasure,
              plan.to,
              plan.namedJoin === true,
            );
      },
    );
  }
  return {
    ...told(plan),
    ...(plan.suggested ? { suggested: plan.suggested } : {}),
    ...(coverage && plan.coverageMeasure !== undefined
      ? { coverage, coverageMeasure: plan.coverageMeasure }
      : {}),
    warnings: repeated === undefined ? plan.warnings : [repeated],
    key: { column: plan.toColumns.join(", "), tested: plan.tested, ...count },
  };
}

/** Adds the join to the cube's file and commits it as the person, once Cube has checked it. */
export async function addJoinTo(context: Context, ask: JoinInput): Promise<Joined> {
  return writeChecked(context, {
    done: "changed",
    plan: async () => planJoin(context, ask),
    first: async (plan) => {
      const { repeated } = await keysOf(context, plan);
      if (repeated !== undefined) {
        throw new CommandError("conflict", repeated);
      }
    },
    check: crossing,
    commit: (plan) => ({ message: `Join ${plan.cube} to ${plan.to}`, result: told(plan) }),
  });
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
  await refuseUsedJoin(context, model, name, to);
  const [measure] = home.cube.measures ?? [];
  const text = dropJoin(home.text, name, to);
  return {
    file: home.file,
    text: isGeography(to) ? await removeMatching(context, model, home, text, to) : text,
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

/** Why each join on a drafted cube can't be made: a joined key that repeats. */
export async function joinRepeats(
  context: Context,
  plan: { readonly joins: readonly JoinPlan[] },
): Promise<string[]> {
  const found: string[] = [];
  // One at a time, so Cube is asked for one draft's counts after another.
  for (const join of plan.joins) {
    const { repeated } = await keysOf(context, join);
    if (repeated !== undefined) {
      found.push(repeated);
    }
  }
  return found;
}

/** Runs a query across each join from a drafted cube's file. Throws when Cube can't. */
export async function runJoins(
  context: Context,
  plan: DraftFile & { readonly joins: readonly JoinPlan[] },
): Promise<void> {
  const checks = plan.joins.flatMap((join) => {
    const check = crossing(join);
    return check === undefined ? [] : [check];
  });
  if (checks.length === 0) {
    return;
  }
  await withCubeDraft(context, plan, async (cube) => {
    for (const check of checks) {
      await runInCube(context, cube, { ...check, done: "published" });
    }
  });
}
