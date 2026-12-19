// Checks a drafted metric against the client's Cube model and works out the change that adds it
// (concept/metrics.md#adding-a-metric): the cube file's new text, who will see the metric, and
// what to warn about. Nothing is written here.
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import type { Term } from "../terms/term.ts";
import { CommandError } from "../errors.ts";
import { measureOf, nameOf, type MetricDraft } from "./draft.ts";
import { readExpression, type Expression } from "./expression.ts";
import { changeable, madeInDipper, usesNote, type Existing, type Named } from "./change.ts";
import { mustKnowGroups, planMember } from "../model/member-plan.ts";
import { findCube, type Located, type ModelCube } from "../model/model.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { overlayModel, type DraftRef, type PlanOptions } from "./draft-deps.ts";
import { retireNotes, termsReplacedBy } from "./retire.ts";
import { wordingWarnings } from "../model/wording-check.ts";
import { segmentOf, type SegmentDraft } from "./segment-draft.ts";
import { printMeasure, type Measure, type MemberList } from "../model/write.ts";
import { peersAround, personalMartColumns } from "../model/reads.ts";
import { isModelName } from "../model/names.ts";
import type { Warehouse } from "../cube/client.ts";

export interface Plan {
  /** The metric's name in queries, such as orders.big_orders. */
  readonly name: string;
  /** The cube file the metric is added to, such as model/cubes/orders.yml. */
  readonly file: string;
  /** The file's text with the metric in it. */
  readonly text: string;
  /** The measure as it is written in the file. */
  readonly definition: string;
  /** The groups that will see the metric. `everyone` alone when everyone will. */
  readonly visibleTo: string[];
  readonly warnings: string[];
  /** The terms that go by one of the metric's names, which publishing removes. */
  readonly retires: Term[];
  /** Whether the model already has it, so this changes it in place. */
  readonly changes: boolean;
  /** Everything that uses the one it changes, in words a person can act on. */
  readonly uses: string[];
  /** The member's cube as it is in the model. */
  readonly home: ModelCube;
  /** The metrics its calculation names in braces, by full name, such as orders.count. */
  readonly reads: string[];
  /** Open drafts this draft relies on to resolve names in its SQL. */
  readonly reliesOn: readonly DraftRef[];
  /** Other cube files modified by open drafts this one relies on, for Cube draft checks. */
  readonly beside?: readonly DraftFile[];
}

const COLUMN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NOTHING: Expression = { columns: [], refs: [] };

/** What tells a new metric from a new segment, wherever the two are placed alike. */
interface Kind {
  readonly noun: "metric" | "segment";
  readonly list: MemberList;
  readonly definition: "measure" | "segment";
}
const METRIC: Kind = { noun: "metric", list: "measures", definition: "measure" };
const SEGMENT: Kind = { noun: "segment", list: "segments", definition: "segment" };

/** What every draft says about where it goes and what it is called. */
type Drafted = Pick<MetricDraft, "cube" | "name" | "title" | "aliases" | "groups">;

interface Placing {
  readonly draft: Drafted;
  readonly kind: Kind;
  /** The member as the cube file will hold it. */
  readonly member: Measure;
  /** The columns and the members its SQL reads. */
  readonly reads: Expression;
  /** The members it names that must be dimensions, not metrics. */
  readonly dimensions: readonly string[];
  /** The metric it says it holds the same number as. */
  readonly copyOf?: string | undefined;
}

/** The change that adds the metric. Throws when the metric can't be added as drafted. */
export async function planMetric(
  context: Context,
  draft: MetricDraft,
  options?: PlanOptions,
): Promise<Plan> {
  const reads = await readSql(draft, context.cube.warehouse);
  return place(
    context,
    {
      draft,
      kind: METRIC,
      member: measureOf(draft),
      reads,
      dimensions: reads.dimensions,
      copyOf: draft.copy_of,
    },
    options,
  );
}

/** The change that adds the segment. Throws when it can't be added as drafted. */
export async function planSegment(
  context: Context,
  draft: SegmentDraft,
  options?: PlanOptions,
): Promise<Plan> {
  const { columns, refs } = await readExpression(
    draft.sql,
    "sql",
    "segment",
    context.cube.warehouse,
  );
  const reads = { columns: plainColumns(columns), refs };
  return place(
    context,
    {
      draft,
      kind: SEGMENT,
      member: segmentOf(draft),
      reads,
      dimensions: refs,
    },
    options,
  );
}

/** The change that adds a member to its cube: the file's new text, and who will see the member. */
async function place(context: Context, placing: Placing, options?: PlanOptions): Promise<Plan> {
  const { draft, kind, member, reads } = placing;
  const short = nameIn(draft, kind);
  const name = `${draft.cube}.${short}`;
  const { model, home, reliesOn, beside } = await overlayModel({
    context,
    cubeName: draft.cube,
    self: name,
    refs: reads.refs,
    copyOf: placing.copyOf,
    options,
  });
  mustBeDimensions(model, home, placing.dimensions);
  mustCopyAnother(model, name, placing.copyOf);
  const named = { noun: kind.noun, list: kind.list, short };
  const was = await changeable(context, model, home, named);
  const changes = was !== undefined;
  const everyGroup = listGroups(await readAccessFile(context.repoDir));
  mustKnowGroups(everyGroup, draft.groups);
  const members = membersRead(model, home, reads.refs);
  const martPersonal =
    reads.columns.length > 0
      ? await personalMartColumns(context.repoDir, home.cube, reads.columns)
      : new Set<string>();
  const planned = planMember({
    home,
    target: named,
    member,
    changes,
    model,
    sources: { columns: reads.columns, members },
    everyGroup,
    narrowed: draft.groups,
    peers: peersAround(model, home.cube),
    personalMartColumns: martPersonal,
  });
  const retires = await termsReplacedBy(context, draft);
  return {
    name,
    file: home.file,
    ...planned,
    definition: printMeasure(member),
    warnings: [
      ...changeNotes(home.cube, named, was),
      ...(await wordingWarnings(context, [{ ...draft, name }], kind.definition)),
      ...retireNotes(retires, draft, kind.noun),
    ],
    retires,
    changes,
    uses: was?.uses ?? [],
    home: home.cube,
    reads: members.filter((each) => isMetric(model, each)),
    reliesOn,
    ...(beside.length > 0 ? { beside } : {}),
  };
}

/**
 * What a draft says when it would change a member the model has: that a person wrote it there,
 * not Dipper, and what uses it.
 */
export function changeNotes(cube: ModelCube, named: Named, was: Existing | undefined): string[] {
  if (was === undefined) {
    return [];
  }
  const name = `${cube.name}.${named.short}`;
  const byHand = madeInDipper(cube, named.list, was.member)
    ? []
    : [
        `${name} is already in the model, written in the model by hand. Publishing changes that ${named.noun} where it stands and keeps its lines this draft says nothing of.`,
      ];
  return [...byHand, ...usesNote(name, was.uses)];
}

/** The member's short name. Throws when it isn't a name. */
function nameIn(draft: Drafted, { noun }: Kind): string {
  const name = nameOf(draft);
  if (!isModelName(name)) {
    throw new CommandError(
      "invalid_input",
      `The title "${draft.title}" doesn't make a name. Give the ${noun} a name in lowercase letters, digits, and underscores.`,
    );
  }
  return name;
}

/** The columns, when each is a name Dipper can check against the model. Throws otherwise. */
function plainColumns(columns: readonly string[]): string[] {
  const odd = columns.filter((column) => !COLUMN.test(column));
  if (odd.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${odd.join(", ")} isn't a column name Dipper can check.`,
    );
  }
  return [...columns];
}

/** What says how a metric is calculated. */
type Calculation = Pick<MetricDraft, "type" | "sql" | "filter">;

/** Throws when the metric's parts don't fit its type. */
function checkShape({ type, sql, filter }: Calculation): void {
  if (sql === undefined && type !== "count") {
    throw new CommandError("invalid_input", `A metric of type ${type} needs sql.`);
  }
  if (type === "number" && filter !== undefined) {
    throw new CommandError(
      "invalid_input",
      "A calculation over other metrics takes no filter. Filter the metrics it is calculated from.",
    );
  }
}

/** What the metric's SQL and filter read. Throws when they don't fit the metric's type. */
export async function readSql(draft: Calculation, warehouse?: Warehouse): Promise<SqlRead> {
  checkShape(draft);
  const { type, sql, filter } = draft;
  const main = sql === undefined ? NOTHING : await readExpression(sql, "sql", "metric", warehouse);
  const filtered =
    filter === undefined ? NOTHING : await readExpression(filter, "filter", "metric", warehouse);
  const calculated = type === "number";
  const columns = plainColumns([...new Set([...main.columns, ...filtered.columns])]);
  // A calculation names other metrics. Anything else names only dimensions, as Cube reads them.
  const dimensions = [...new Set([...(calculated ? [] : main.refs), ...filtered.refs])];
  return { columns, refs: [...new Set([...main.refs, ...filtered.refs])], dimensions };
}

/** What a metric's SQL and filter read: its columns, its members in braces, and those that must be dimensions. */
export interface SqlRead extends Expression {
  readonly dimensions: readonly string[];
}

/** Throws when a member that must be a dimension, in a filter or a metric that isn't a calculation, is a metric. */
function mustBeDimensions(model: readonly Located[], home: Located, refs: readonly string[]): void {
  const metrics = membersRead(model, home, refs).filter((each) => isMetric(model, each));
  if (metrics.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${metrics.join(", ")} is a metric. A filter, or a metric that isn't type number, reads the cube's columns and dimensions; to calculate from metrics, use type number.`,
    );
  }
}

/**
 * The full names of the members the SQL names in braces. Throws when one isn't in this cube or in
 * a cube this one joins.
 */
export function membersRead(
  model: readonly Located[],
  home: Located,
  refs: readonly string[],
): string[] {
  const joined = new Set([home.cube.name, ...(home.cube.joins ?? []).map((join) => join.name)]);
  return refs.map((ref) => {
    const [first = "", second] = ref.split(".");
    const cubeName = second === undefined ? home.cube.name : first;
    const name = second ?? first;
    if (!joined.has(cubeName)) {
      throw new CommandError(
        "invalid_input",
        `{${ref}} is in the ${cubeName} cube, which ${home.cube.name} doesn't join. A metric can be calculated only from its own cube and the cubes it joins.`,
      );
    }
    const { cube } = findCube(model, cubeName);
    if (![...(cube.measures ?? []), ...(cube.dimensions ?? [])].some((m) => m.name === name)) {
      throw new CommandError(
        "invalid_input",
        `${cubeName} has no metric or dimension named ${name}.`,
      );
    }
    return `${cubeName}.${name}`;
  });
}

/** Whether the member with this full name is a metric, not a dimension. */
/** Throws when the metric a draft says it copies is itself, or isn't a metric in the model. */
function mustCopyAnother(model: readonly Located[], name: string, copyOf?: string): void {
  if (copyOf === undefined) {
    return;
  }
  const [cubeName = ""] = copyOf.split(".");
  const known = model.some(({ cube }) => cube.name === cubeName) && isMetric(model, copyOf);
  if (copyOf === name || !known) {
    throw new CommandError(
      "invalid_input",
      `copy_of names ${copyOf}, which isn't another metric in the model. Give the full name of the metric this one holds the same number as, such as sales.net_revenue.`,
    );
  }
}

function isMetric(model: readonly Located[], member: string): boolean {
  const [cubeName = "", name = ""] = member.split(".");
  const { cube } = findCube(model, cubeName);
  return (cube.measures ?? []).some((measure) => measure.name === name);
}
