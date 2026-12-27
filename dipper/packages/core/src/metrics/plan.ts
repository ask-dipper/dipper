// Plans a metric, segment or dimension against the Cube model (concept/metrics.md):
// the cube file's new text, who will see the member, and
// what to warn about. Nothing is written here.
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import type { Term } from "../terms/term.ts";
import { CommandError } from "../errors.ts";
import { measureOf, nameOf, type MetricDraft } from "./draft.ts";
import { readExpression, type Expression } from "./expression.ts";
import { changeable, changeNotes, type Existing, type Named } from "./change.ts";
import { mustKnowGroups, planMember } from "../model/member-plan.ts";
import type { Asked } from "../model/visibility.ts";
import { findCube, type Located, type ModelCube } from "../model/model.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import {
  overlayModel,
  targetIn,
  type DraftRef,
  type Overlaid,
  type PlanOptions,
} from "./draft-deps.ts";
import { retireNotes, termsReplacedBy } from "./retire.ts";
import { wordingWarnings } from "../model/wording-check.ts";
import { segmentOf, type SegmentDraft } from "./segment-draft.ts";
import { printMeasure, type Measure } from "../model/write.ts";
import { factsIn, peersAround } from "../model/reads.ts";
import { isColumnName, isModelName } from "../model/names.ts";
import type { Warehouse } from "../warehouse-settings.ts";

export interface Plan {
  /** The member's name in queries, such as orders.big_orders. */
  readonly name: string;
  /** Its cube file, such as model/cubes/orders.yml. */
  readonly file: string;
  /** The file's text with this change. */
  readonly text: string;
  /** The member as it is written in the file. */
  readonly definition: string;
  /** The groups that will see it. `everyone` alone when everyone will. */
  readonly visibleTo: string[];
  readonly warnings: string[];
  /** Warnings the person approving this draft must hear, including changes to a date or pii. */
  readonly cautions: string[];
  /** The terms replaced by this member's names. */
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

const NOTHING: Expression = { columns: [], refs: [] };

const METRIC = { noun: "metric", list: "measures" } as const;
const SEGMENT = { noun: "segment", list: "segments" } as const;
type Kind = typeof METRIC | typeof SEGMENT;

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
  const overlay = await overlayModel({
    context,
    cubeName: draft.cube,
    self: name,
    refs: reads.refs,
    copyOf: placing.copyOf,
    options,
  });
  const { model, home } = overlay;
  mustBeDimensions(model, home, placing.dimensions);
  mustCopyAnother(model, name, placing.copyOf);
  const named = { ...kind, short };
  const was = await changeable(context, model, home, named);
  const everyGroup = listGroups(await readAccessFile(context.repoDir));
  mustKnowGroups(everyGroup, draft.groups);
  const members = membersRead(model, home, reads.refs);
  return planChange(context, draft, {
    overlay,
    named,
    was,
    member,
    sources: { columns: reads.columns, members },
    everyGroup,
    peers: peersAround(model, home.cube),
    facts: await factsIn(context.repoDir, home.cube, reads.columns),
  });
}

interface Change extends Pick<Asked, "sources" | "everyGroup" | "peers" | "facts"> {
  readonly overlay: Overlaid;
  readonly named: Named;
  readonly was: Existing | undefined;
  readonly member: Measure;
  readonly cautions?: (visibleTo: string[]) => string[];
}

/** Once the sources are known, all three kinds use the same placement, access and review rules. */
export async function planChange(context: Context, draft: Drafted, change: Change): Promise<Plan> {
  const { overlay, named, was, member, cautions: warn, ...audience } = change;
  const { model, home, reliesOn, beside } = overlay;
  const name = `${home.cube.name}.${named.short}`;
  const changes = was !== undefined;
  const dimension = named.noun === "dimension";
  const planned = planMember({
    home,
    model,
    target: named,
    member,
    changes,
    ...audience,
    narrowed: draft.groups,
    ...(dimension ? { dimension: true } : {}),
  });
  const cautions = warn?.(planned.visibleTo) ?? [];
  const retires = await termsReplacedBy(context, draft);
  const wording = await wordingWarnings(context, [{ ...draft, name }], named.noun);
  return {
    name,
    file: home.file,
    ...planned,
    definition: printMeasure(member),
    warnings: [
      ...changeNotes(home.cube, named, was),
      ...cautions,
      ...wording,
      ...retireNotes(retires, draft, named.noun),
    ],
    retires,
    changes,
    uses: was?.uses ?? [],
    home: home.cube,
    cautions,
    reads: dimension ? [] : audience.sources.members.filter((each) => isMetric(model, each)),
    reliesOn,
    ...(beside.length > 0 ? { beside } : {}),
  };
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
  const odd = columns.filter((column) => !isColumnName(column));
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
  return refs.map((ref) => {
    const { cubeName, memberName: name, joined } = targetIn(home.cube, ref);
    if (!joined) {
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

/** Whether the member with this full name is a metric, not a dimension. */
function isMetric(model: readonly Located[], member: string): boolean {
  const [cubeName = "", name = ""] = member.split(".");
  const { cube } = findCube(model, cubeName);
  return (cube.measures ?? []).some((measure) => measure.name === name);
}
