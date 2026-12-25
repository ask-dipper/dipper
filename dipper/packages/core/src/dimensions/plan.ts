// Checks a drafted dimension against the client's dbt project and Cube model and works out the
// change that adds it (concept/metrics.md#changing-the-model): the cube file's new text, who will
// see the dimension, and what to warn about. Nothing is written here.
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { timeSqlOf } from "../cubes/day-sql.ts";
import { columnOf } from "../cubes/members.ts";
import { sameColumn, unreviewed } from "../model/column-facts.ts";
import { columnsOf, describedColumns, peersAround, readFacts } from "../model/reads.ts";
import { CommandError } from "../errors.ts";
import { optionalMarts, warehouseMarts } from "../model/warehouse.ts";
import type { Mart, MartColumn } from "../marts/dbt.ts";
import { changeable, type Existing } from "../metrics/change.ts";
import { readExpression } from "../metrics/expression.ts";
import type { ModelCube } from "../model/model.ts";
import { mustKnowGroups, planMember } from "../model/member-plan.ts";
import { overlayModel, type PlanOptions } from "../metrics/draft-deps.ts";
import { changeNotes, type Plan } from "../metrics/plan.ts";
import { retireNotes, termsReplacedBy } from "../metrics/retire.ts";
import {
  extendsAnother,
  peersFlag,
  peersMarking,
  personalIn,
  type Peer,
} from "../model/visibility.ts";
import { isPersonal } from "../model/policy.ts";
import { aliasWarnings } from "../model/wording-check.ts";
import type { Warehouse } from "../warehouse-settings.ts";
import { dimensionRefs } from "./refs.ts";
import { printMeasure, type Measure } from "../model/write.ts";
import { fullName, shortName, type DimensionDraft } from "./draft.ts";

const LIST = "dimensions";

/** What the mart and the model say of the column, beyond what the draft does. */
interface FromColumn {
  /** The SQL the dimension reads: its column, a date column's start of day, or the draft's expression. */
  readonly sql: string;
  /** dbt's description of the column, for a draft that gives none. */
  readonly description?: string | undefined;
  /** Whether dbt or another member that reads the column flags it as customer details. */
  readonly personal: boolean;
  /** True when the draft takes the flag off a dimension the cube has. */
  readonly unflag?: boolean;
}

/**
 * The Cube dimension a draft becomes. `made_in_dipper` marks it as one Dipper may change later,
 * unlike a dimension written in the model by hand.
 */
function dimensionOf(draft: DimensionDraft, column: FromColumn): Measure {
  const description = draft.description ?? column.description;
  return {
    name: shortName(draft),
    title: draft.title,
    ...(description === undefined ? {} : { description }),
    sql: column.sql,
    type: draft.type,
    meta: {
      // A key that is there with no value takes the flag out of the file when the dimension changes.
      ...(column.unflag === true
        ? { pii: undefined }
        : draft.pii === true || column.personal
          ? { pii: true }
          : {}),
      ...(draft.aliases === undefined ? {} : { aliases: draft.aliases }),
      ...(draft.unlisted === true ? { unlisted: true } : {}),
      made_in_dipper: true,
    },
  };
}

/**
 * The columns the cube reads that are known, once each the dimension reads is among them. Throws
 * for one nobody has described or reviewed, since it could hold personal data.
 */
function martOf(marts: readonly Mart[], cube: ModelCube, reads: readonly string[]): Mart {
  const missing = readFacts(cube, marts, reads).unreviewed;
  if (missing.length > 0) {
    throw unreviewed(cube.name, missing);
  }
  return (
    columnsOf(cube, marts) ?? {
      name: cube.name,
      file: `model/cubes/${cube.name}.yml`,
      layer: "mart",
      columns: [],
    }
  );
}

/** What is known of a column martOf found. */
const factOf = (mart: Mart, name: string): MartColumn =>
  mart.columns.find((column) => sameColumn(column.name, name)) ?? columnOf(mart, name);

interface Flag {
  /** True when the draft takes the pii flag off a dimension that has it. */
  readonly unflag: boolean;
  /** Whether the dimension is flagged once the draft is published. */
  readonly personal: boolean;
}

/** Why the flag stays: the place that marks the column personal is where it comes off. */
function sourceFlagError(
  { home, described, mart, draft }: Drafted,
  flagged: readonly string[],
): CommandError {
  const stays = `${fullName(draft)} stays flagged`;
  const bySource = flagged.filter(
    (column) =>
      described?.columns.some(({ name, pii }) => pii === true && sameColumn(name, column)) === true,
  );
  if (bySource.length === 0) {
    return new CommandError(
      "conflict",
      `The review of ${home.name}'s columns marks ${flagged.join(", ")} as personal data, so ${stays}. Record pii false with cube.review first.`,
    );
  }
  return new CommandError(
    "conflict",
    warehouseMarts(home).length > 0
      ? `The warehouse definition flags ${bySource.join(", ")} as personal data. ${stays}.`
      : `dbt flags ${bySource.join(", ")} of ${mart.name} as customer details (pii: true), so ${stays}. Take the flag off with dbt.draft first.`,
  );
}

/** Throws while the column is marked as personal data, here or by another cube on the same table. */
function mustUnflag(drafted: Drafted, marked: readonly string[]): void {
  if (marked.length > 0) {
    throw sourceFlagError(drafted, marked);
  }
  for (const column of drafted.columns) {
    const [cube] = peersMarking(drafted.others, column);
    if (cube !== undefined) {
      throw new CommandError(
        "conflict",
        `${cube} reads the same table and marks ${column} as personal data, so ${fullName(drafted.draft)} stays flagged. If it isn't, record pii false for ${cube} with cube.review first.`,
      );
    }
  }
}

/**
 * Whether the dimension is personal data: by the draft, the column's facts, or another member that reads
 * the column, here or in another cube on the mart. A draft that says pii false takes the flag off a
 * dimension that has it. Throws when the column itself is marked, which is then where the flag comes off.
 */
function flagOf(drafted: Drafted, was: Existing | undefined): Flag {
  const { home, others, mart, draft, columns, byRefs } = drafted;
  const byDbt = columns.filter((column) => factOf(mart, column).pii === true);
  const unflag = draft.pii === false && isPersonal(was?.member.meta);
  if (unflag) {
    mustUnflag(drafted, byDbt);
  }
  const byOthers =
    byRefs ||
    personalIn(home, columns).length > 0 ||
    columns.some((column) => peersFlag(others, column));
  return { unflag, personal: !unflag && (draft.pii === true || byDbt.length > 0 || byOthers) };
}

/** What a draft says when it takes the pii flag off. */
function unflagNote(draft: DimensionDraft, groups: readonly string[]): string {
  return `Publishing takes the pii flag off ${fullName(draft)}, so ${draft.title} is shown to everyone who sees the dimension (${groups.join(", ")}), not only to people with the pii scope. Check that the person asked for that.`;
}

interface Drafted {
  readonly home: ModelCube;
  /** The other cubes on a mart the cube reads. */
  readonly others: readonly Peer[];
  readonly mart: Mart;
  /** The columns as dbt or the warehouse definition gives them, without what cube.review recorded. */
  readonly described: Mart | undefined;
  readonly draft: DimensionDraft;
  /** The mart's columns the dimension reads. */
  readonly columns: readonly string[];
  /** Whether a dimension it reads in braces is customer details. */
  readonly byRefs: boolean;
  /** The client's time zone, which a date column's day starts in, and the warehouse Cube reads. */
  readonly zone: Parameters<typeof timeSqlOf>[1];
}

/** What the dimension reads: its SQL as the cube file will hold it, the columns and the members it names. */
interface Reads {
  readonly sql: string;
  readonly columns: readonly string[];
  readonly refs: readonly string[];
}

/** The draft's column, or its SQL once the parser has read it. Throws when it gives neither or both. */
async function readsOf(
  { column, sql, name }: DimensionDraft,
  warehouse: Warehouse | undefined,
): Promise<Reads> {
  if (column !== undefined) {
    if (sql !== undefined) {
      throw new CommandError("invalid_input", "Give the dimension a column or sql, not both.");
    }
    return { sql: column, columns: [column], refs: [] };
  }
  if (sql === undefined) {
    throw new CommandError(
      "invalid_input",
      "Give the dimension a column of the mart, or sql over its columns.",
    );
  }
  if (name === undefined) {
    throw new CommandError(
      "invalid_input",
      "A dimension written as sql needs a name, such as order_day.",
    );
  }
  const { columns, refs } = await readExpression(sql, "sql", "dimension", warehouse);
  return { sql, columns, refs };
}

/** What a draft says of the date its cube's metrics are counted by. Throws when it stops being a time. */
function dateNotes(draft: DimensionDraft, was: Existing | undefined): string[] {
  if (was?.date !== true) {
    return [];
  }
  const name = fullName(draft);
  if (draft.type !== "time") {
    throw new CommandError(
      "conflict",
      `${name} is the date the cube's metrics are counted by, so it stays a time. Change the cube's date with cube.change first.`,
    );
  }
  return [
    `${name} is the date the cube's metrics are counted by, so publishing moves which day every metric of ${draft.cube} counts a row on. Check a day's numbers after.`,
  ];
}

/** The dimension as the cube file will hold it, and its flag. Throws for a column dbt doesn't describe. */
function written(
  drafted: Drafted,
  sql: string,
  was: Existing | undefined,
): { member: Measure; flag: Flag } {
  const { mart, draft, columns, zone } = drafted;
  const [first] = columns.map((column) => factOf(mart, column));
  const flag = flagOf(drafted, was);
  // A draft that names a column gets dbt's description, and a date column read on its own day.
  const own = draft.column === undefined ? undefined : first;
  const reads = own !== undefined && draft.type === "time" ? timeSqlOf(own, zone) : sql;
  return {
    member: dimensionOf(draft, { sql: reads, description: own?.description, ...flag }),
    flag,
  };
}

/** A dimension's plan, with what whoever allows its publish must be told beyond what it is. */
export interface DimensionPlan extends Plan {
  /** That it moves the cube's date, or shows a customer detail to more people. */
  readonly cautions: string[];
}

/** The plan once the dimension has its place in the cube's file, with what to warn about. */
async function finalizeDimensionPlan(
  context: Context,
  draft: DimensionDraft,
  {
    overlay: { home, reliesOn, beside },
    named,
    was,
    drafted: { member, flag },
    planned,
  }: {
    overlay: Awaited<ReturnType<typeof overlayModel>>;
    named: Parameters<typeof changeNotes>[1];
    was: Existing | undefined;
    drafted: ReturnType<typeof written>;
    planned: ReturnType<typeof planMember>;
  },
): Promise<DimensionPlan> {
  const name = fullName(draft);
  const retires = await termsReplacedBy(context, draft);
  const cautions = [
    ...dateNotes(draft, was),
    ...(flag.unflag ? [unflagNote(draft, planned.visibleTo)] : []),
  ];
  return {
    cautions,
    name,
    file: home.file,
    ...planned,
    definition: printMeasure(member),
    warnings: [
      ...changeNotes(home.cube, named, was),
      ...cautions,
      ...(await aliasWarnings(context, { name, aliases: draft.aliases ?? [] })),
      ...retireNotes(retires, draft, "dimension"),
    ],
    retires,
    changes: was !== undefined,
    uses: was?.uses ?? [],
    home: home.cube,
    reads: [],
    reliesOn,
    ...(beside.length > 0 ? { beside } : {}),
  };
}

/** The change that adds the dimension. Throws when it can't be added as drafted. */
export async function planDimension(
  context: Context,
  draft: DimensionDraft,
  options?: PlanOptions,
): Promise<DimensionPlan> {
  const [marts, reads, access] = await Promise.all([
    optionalMarts(context.repoDir),
    readsOf(draft, context.cube.warehouse),
    readAccessFile(context.repoDir),
  ]);
  const short = shortName(draft);
  const name = fullName(draft);
  const overlay = await overlayModel({
    context,
    cubeName: draft.cube,
    self: name,
    refs: reads.refs,
    options,
  });
  const { model, home } = overlay;
  const refs = dimensionRefs(model, home, name, reads.refs);
  const named = { noun: "dimension" as const, list: LIST, short } as const;
  const was = await changeable(context, model, home, named);
  if (home.cube.extends !== undefined) {
    throw extendsAnother(home.cube.name, "dimension");
  }
  const others = peersAround(model, home.cube);
  const mart = martOf(marts, home.cube, reads.columns);
  const zone = { timezone: context.timezone, warehouse: context.cube.warehouse };
  const drafted = written(
    {
      home: home.cube,
      others,
      mart,
      described: describedColumns(home.cube, marts),
      draft,
      columns: reads.columns,
      zone,
      byRefs: refs.personal,
    },
    reads.sql,
    was,
  );
  const everyGroup = listGroups(access);
  mustKnowGroups(everyGroup, draft.groups);
  const planned = planMember({
    home,
    target: named,
    member: drafted.member,
    changes: was !== undefined,
    model,
    sources: { columns: reads.columns, members: refs.members },
    everyGroup,
    narrowed: draft.groups,
    dimension: true,
    peers: others,
  });
  return finalizeDimensionPlan(context, draft, { overlay, named, was, drafted, planned });
}
