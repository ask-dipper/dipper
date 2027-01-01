// Checks a drafted cube against the client's dbt project and Cube model and works out the file
// that adds it (concept/metrics.md#adding-a-cube): the file's text, who will see each member, and
// what to warn about. Nothing is written here.
import { optionalMartTables, warehouseMarts } from "../model/warehouse.ts";
import { checkFilter, warehousePlan } from "./warehouse-plan.ts";
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { readMartTables, type Mart } from "../marts/dbt.ts";
import { nameOf } from "../metrics/draft.ts";
import { cubesIn, readModel, type Located, type ModelCube } from "../model/model.ts";
import { mustKnowGroups } from "../model/member-plan.ts";
import { EVERYONE } from "../model/policy.ts";
import { peersFlag } from "../model/visibility.ts";
import { wordingWarnings } from "../model/wording-check.ts";
import { accessOf, type Readable } from "./access.ts";
import type { CubeDraft } from "./draft.ts";
import { findMart, membersOf, type Key } from "./members.ts";
import { planLookups, type LookupCount } from "./lookup-plan.ts";
import { keyMeasures, type KeyCheck } from "./key-count.ts";
import { printCube, type Printed } from "./print.ts";
import { prefixesOf, tableOf, type KnownTables } from "../marts/table.ts";
import { readTablesNamed, withoutScratch } from "../warehouse/tables.ts";
import { peersOf, tablesOf, withLookups } from "../model/reads.ts";
import { isModelName } from "../model/names.ts";
import { planJoinIn, type JoinPlan } from "./join-plan.ts";
import { datedCube, type Dated } from "./calendar-join.ts";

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

/** Warnings about each metric's names. Throws when another metric has a title. */
async function wordingOf(context: Context, name: string, draft: CubeDraft): Promise<string[]> {
  const metrics = draft.metrics.map((metric) => ({ ...metric, name: `${name}.${nameOf(metric)}` }));
  return wordingWarnings(context, metrics);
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
    table:
      draft.warehouse?.sql !== undefined && draft.table === undefined ? "" : tableOf(known, draft),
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

/**
 * The places the warehouse itself has the mart, for a cube no other cube settles the table of, as
 * the first in a workspace is.
 */
async function builtTables(
  context: Context,
  known: KnownTables,
  { mart, table, warehouse }: CubeDraft,
): Promise<string[]> {
  const settled = table !== undefined || warehouse !== undefined;
  if (settled || context.cubeDrafts === undefined || prefixesOf(known, mart).length > 0) {
    return [];
  }
  const found = withoutScratch(await readTablesNamed(context, mart));
  return found.map(({ catalog, schema }) => `${catalog}.${schema}.${mart}`);
}

async function cubeSource(context: Context, draft: CubeDraft) {
  const [model, { marts: dbt, schemas }] = await Promise.all([
    readModel(context.repoDir),
    draft.warehouse === undefined
      ? readMartTables(context.repoDir)
      : optionalMartTables(context.repoDir),
  ]);
  const { name, file } = await placeOf(context, model, draft);
  const source =
    draft.warehouse === undefined
      ? undefined
      : await warehousePlan(context, draft, draft.warehouse, file);
  const marts = [...dbt, ...(source?.marts ?? [])];
  if (source !== undefined) {
    checkSources(marts, source.marts, model);
  }
  findMart(marts, draft.mart);
  const cubes = { tables: model.flatMap(({ cube }) => tablesOf(cube)), marts, schemas };
  const built = await builtTables(context, cubes, draft);
  const known = { ...cubes, tables: [...cubes.tables, ...built] };
  const { table, looked, mart } = readingOf(context, known, draft);
  return { model, name, file, source, marts, table, looked, mart };
}

/** The file that adds the cube. Throws when the cube can't be added as drafted. */
export async function planCube(context: Context, draft: CubeDraft): Promise<CubePlan> {
  const { model, name, file, source, marts, table, looked, mart } = await cubeSource(
    context,
    draft,
  );
  const groups = [...new Set(draft.groups)];
  mustKnowGroups(listGroups(await readAccessFile(context.repoDir)), groups);
  const others = peersOf(model, { name, mart: draft.mart, lookups: looked.lookups });
  await checkFilter(context, draft, others);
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
    meta: {
      ...metaOf(draft, date),
      ...(source === undefined ? {} : { warehouse: source.metadata }),
    },
    ...(source?.sql === undefined ? {} : { sql: source.sql }),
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
    ...(key.tested ? {} : { keyCheck: keyCheckOf(file, cube, key) }),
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
      context.cube.warehouse,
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

/** Count the new cube's key from a draft with the two private measures and no policy. */
function keyCheckOf(file: string, cube: Omit<Printed, "policy">, key: Key): KeyCheck {
  const measures = [...cube.measures, ...keyMeasures(key.count)];
  return { file, cube: cube.name, text: printCube({ ...cube, measures }) };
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

/** Never replace dbt tests or undo a privacy decision from another cube's source contract. */
function checkSources(
  marts: readonly Mart[],
  sources: readonly Mart[],
  model: readonly Located[],
): void {
  const seen = new Set<string>();
  for (const { name } of marts) {
    if (seen.has(name)) {
      throw invalidInput(
        `Don't override existing metadata for ${name}. Use its dbt model or choose a different relation.`,
      );
    }
    seen.add(name);
  }
  const personal = new Set(
    model
      .flatMap(({ cube }) => warehouseMarts(cube))
      .flatMap((mart) =>
        mart.columns
          .filter((column) => column.pii === true)
          .map((column) => `${mart.name}.${column.name}`),
      ),
  );
  for (const mart of sources) {
    for (const column of mart.columns) {
      if (column.pii !== true && personal.has(`${mart.name}.${column.name}`)) {
        throw invalidInput(
          `${mart.name}.${column.name} was reviewed as personal data. Keep pii true.`,
        );
      }
    }
  }
}
