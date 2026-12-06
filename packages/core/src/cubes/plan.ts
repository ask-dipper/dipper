// Checks a drafted cube against the client's dbt project and Cube model and works out the file
// that adds it (concept/metrics.md#adding-a-cube): the file's text, who will see each member, and
// what to warn about. Nothing is written here.
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { readRelations, readSchemas, type Mart } from "../marts/dbt.ts";
import { nameOf } from "../metrics/draft.ts";
import { cubesIn, readModel, type Located, type ModelCube } from "../model/model.ts";
import { peersFlag } from "../model/visibility.ts";
import { wordingWarnings } from "../metrics/wording-check.ts";
import { accessOf, type Readable } from "./access.ts";
import type { CubeDraft } from "./draft.ts";
import { findMart, membersOf, type Key } from "./members.ts";
import { planLookups, type LookupCount } from "./lookup-plan.ts";
import { printCube } from "./print.ts";
import { tableOf, type KnownTables } from "../marts/table.ts";
import { peersOf, tablesOf, withLookups } from "../model/reads.ts";
import { isModelName } from "../model/names.ts";
import { planJoinIn, type JoinPlan } from "./join.ts";
import { datedCube, type Dated } from "./calendar-join.ts";

const EVERYONE = "everyone";

/** A member of the planned cube, as its author is told of it. */
interface PlannedMember {
  /** Its name in queries, such as refunds.amount. */
  readonly name: string;
  /** The name people see, such as Refunded amount. */
  readonly title: string;
  readonly kind: "metric" | "dimension" | "segment";
  /** The groups that will see it. `everyone` alone when everyone will. */
  readonly visibleTo: string[];
}

/** The draft Cube counts an untested key from: the cube with two counts and no policy. */
interface KeyCheck {
  readonly file: string;
  readonly text: string;
  /** The measure that counts the mart's rows. */
  readonly rows: string;
  /** The measure that counts the key's distinct values. */
  readonly keys: string;
}

export interface CubePlan {
  /** The cube's name in queries, such as refunds. */
  readonly name: string;
  /** The file the cube is written to, such as model/cubes/refunds.yml. */
  readonly file: string;
  readonly text: string;
  readonly table: string;
  readonly key: Key;
  readonly members: PlannedMember[];
  readonly warnings: string[];
  /** The cube's time dimension by full name, when it has one. */
  readonly date?: string;
  /** Set when dbt doesn't test the key, for Cube to count it. */
  readonly keyCheck?: KeyCheck;
  /** The lookups whose key dbt doesn't test, for Cube to count. */
  readonly lookupCounts: readonly LookupCount[];
  /** The joins to other cubes, each as cube.join.add plans it, in the order drafted. */
  readonly joins: readonly JoinPlan[];
  /** The calendar cube's file, when the model lacks it and the cube's date joins it. */
  readonly beside: Dated["beside"];
  /** Whether the cube's date joins it to the calendar cube. */
  readonly onCalendar: boolean;
}

/** The cube's name and file. Throws when the model already has either. */
async function placeOf(
  context: Context,
  model: readonly Located[],
  draft: CubeDraft,
): Promise<{ name: string; file: string }> {
  const name = nameOf(draft);
  if (!isModelName(name)) {
    throw invalidInput(
      `The title "${draft.title}" doesn't make a name. Give the cube a name in lowercase letters, digits, and underscores.`,
    );
  }
  const file = `model/cubes/${name}.yml`;
  const taken =
    model.some(({ cube }) => cube.name === name) ||
    (await repoText(context.repoDir, file)) !== undefined;
  if (taken) {
    throw new CommandError(
      "conflict",
      `The model already has a cube named ${name}, or the file ${file}. Pick another name, or change that cube's title, description, date, and sources with cube.change.`,
    );
  }
  return { name, file };
}

/** Throws when the draft names a group access.yaml doesn't have. */
async function mustBeGroups(context: Context, groups: readonly string[]): Promise<void> {
  const known = listGroups(await readAccessFile(context.repoDir));
  const unknown = groups.filter((group) => !known.includes(group));
  if (unknown.length > 0) {
    throw invalidInput(`access.yaml has no group ${unknown.join(", ")}.`);
  }
}

/** Warnings about each metric's names. Throws when another metric has a title. */
async function wordingOf(context: Context, name: string, draft: CubeDraft): Promise<string[]> {
  const warned = await Promise.all(
    draft.metrics.map(async (metric) =>
      wordingWarnings(context, { ...metric, name: `${name}.${nameOf(metric)}` }),
    ),
  );
  return warned.flat();
}

/** The draft's table, its lookups as planned, and the columns it reads: its mart's and theirs. */
function readingOf(
  context: Context,
  known: KnownTables & { readonly marts: readonly Mart[] },
  draft: CubeDraft,
) {
  const base = findMart(known.marts, draft.mart);
  const looked = planLookups(draft.lookups ?? [], {
    mart: base,
    marts: known.marts,
    known,
    was: [],
    warehouse: context.cube.warehouse,
  });
  return {
    table: tableOf(known, draft),
    looked,
    mart: withLookups(base, looked.lookups, known.marts),
  };
}

/** The new cube's meta: its icon, sources, and date, and the mark that Dipper added it. */
function metaOf(draft: CubeDraft, date: string | undefined): Record<string, unknown> {
  return {
    ...(draft.icon === undefined ? {} : { icon: draft.icon }),
    ...(draft.sources === undefined ? {} : { sources: draft.sources }),
    ...(date === undefined ? {} : { date }),
    made_in_dipper: true,
  };
}

/** The cube's file with its drafted joins and, for a cube with a date, its join to the calendar. */
async function linkedOf(
  context: Context,
  draft: CubeDraft,
  unjoined: Unjoined & { readonly date: string | undefined },
): Promise<{
  written: Pick<CubePlan, "text" | "beside" | "onCalendar">;
  joins: readonly JoinPlan[];
  /** Why the cube has a date and no join to the calendar, when it hasn't. */
  said: readonly string[];
}> {
  const { text, joins } = joinedOf(context, unjoined, draft);
  const { model, file, date } = unjoined;
  const dated = await datedCube(context, { text, cube: onlyCube(file, text), date, model });
  return {
    written: { text: dated.text, beside: dated.beside, onCalendar: dated.joined },
    joins,
    said: dated.reason === undefined ? [] : [dated.reason],
  };
}

/** The file that adds the cube. Throws when the cube can't be added as drafted. */
export async function planCube(context: Context, draft: CubeDraft): Promise<CubePlan> {
  const [model, marts, schemas] = await Promise.all([
    readModel(context.repoDir),
    readRelations(context.repoDir),
    readSchemas(context.repoDir),
  ]);
  const { name, file } = await placeOf(context, model, draft);
  const known = { tables: model.flatMap(({ cube }) => tablesOf(cube)), marts, schemas };
  const { table, looked, mart } = readingOf(context, known, draft);
  const groups = [...new Set(draft.groups)];
  await mustBeGroups(context, groups);
  const others = peersOf(model, { name, mart: draft.mart, lookups: looked.lookups });
  // A column another cube on its mart flags as personal data is personal here too.
  const flagged = new Set(
    mart.columns.map(({ name: column }) => column).filter((column) => peersFlag(others, column)),
  );
  const { key, dimensions, measures, segments, readable, date } = await membersOf(mart, {
    name,
    draft,
    flagged,
    zone: { timezone: context.timezone, warehouse: context.cube.warehouse },
  });
  const access = accessOf({ members: readable, groups, others, key: key.dimension });
  const cube = {
    name,
    title: draft.title,
    description: draft.description,
    mart: draft.mart,
    table,
    lookups: looked.lookups,
    meta: metaOf(draft, date),
    measures,
    dimensions,
    segments,
  };
  const printed = printCube({ ...cube, policy: access.policy });
  mustHold(file, printed, name);
  const linked = await linkedOf(context, draft, { model, marts, file, text: printed, date });
  const { joins } = linked;
  return {
    name,
    file,
    ...linked.written,
    table,
    key,
    members: plannedMembers(name, readable, access.visibleTo),
    warnings: [
      ...access.warnings,
      ...looked.warnings,
      ...joins.flatMap((join) => join.warnings),
      ...linked.said,
      ...(await wordingOf(context, name, draft)),
    ],
    lookupCounts: looked.counts,
    joins,
    ...(date === undefined ? {} : { date: `${name}.${date}` }),
    ...(key.tested ? {} : { keyCheck: keyCheckOf(file, name, key, cube) }),
  };
}

interface Unjoined {
  readonly model: readonly Located[];
  readonly marts: readonly Mart[];
  readonly file: string;
  readonly text: string;
}

/** The cube's file with each join the draft asks for, planned as cube.join.add plans one. */
function joinedOf(
  context: Context,
  { model, marts, file, text }: Unjoined,
  draft: CubeDraft,
): { text: string; joins: JoinPlan[] } {
  const name = nameOf(draft);
  const joins: JoinPlan[] = [];
  let joined = text;
  for (const join of draft.joins ?? []) {
    const home = cubesIn(file, joined).map((located) => ({ ...located, text: joined }));
    const plan = planJoinIn(
      context,
      { model: [...model, ...home], marts },
      { ...join, cube: name },
    );
    joins.push(plan);
    joined = plan.text;
  }
  return { text: joined, joins };
}

/** Each member people will see, by its name in queries, with the groups that will see it. */
function plannedMembers(
  cube: string,
  readable: readonly Readable[],
  visibleTo: ReadonlyMap<string, readonly string[]>,
): PlannedMember[] {
  return readable.map((member) => {
    const seen = visibleTo.get(member.name) ?? [];
    return {
      name: `${cube}.${member.name}`,
      title: member.title,
      kind: member.what,
      visibleTo: seen.includes(EVERYONE) ? [EVERYONE] : [...seen],
    };
  });
}

/** The draft Cube counts the key from. */
function keyCheckOf(
  file: string,
  name: string,
  key: Key,
  cube: Omit<Parameters<typeof printCube>[0], "policy">,
): NonNullable<CubePlan["keyCheck"]> {
  const counts = [
    { name: "dipper_rows", type: "count" },
    { name: "dipper_keys", sql: key.count, type: "count_distinct" },
  ];
  return {
    file,
    text: printCube({ ...cube, measures: [...cube.measures, ...counts] }),
    rows: `${name}.dipper_rows`,
    keys: `${name}.dipper_keys`,
  };
}

/** Throws unless the text reads as the one cube. */
function mustHold(file: string, text: string, name: string): void {
  const cubes = cubesIn(file, text);
  if (cubes.length !== 1 || cubes[0]?.cube.name !== name) {
    throw new CommandError("invalid_file", `Dipper couldn't write ${name} as a cube.`);
  }
}

/** The one cube the planned file holds. */
function onlyCube(file: string, text: string): ModelCube {
  const [found] = cubesIn(file, text);
  if (found === undefined) {
    throw new CommandError("invalid_file", `Dipper couldn't read ${file} as a cube.`);
  }
  return found.cube;
}
