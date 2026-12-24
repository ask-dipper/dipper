// Recording what is known of a cube's columns (concept/metrics.md#column-facts): whether each is
// personal data, its type, whether it is unique, and the cube column it points at. The facts go in
// the cube's own meta, beside what dbt says, and can never lift a flag dbt sets. Cube counts each
// column first, so a column the cube lacks or a unique claim that is false is never recorded.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError, invalidInput } from "../errors.ts";
import {
  FACTS_KEY,
  rawFacts,
  recordedFacts,
  sameColumn,
  withFacts,
  type ColumnFact,
} from "../model/column-facts.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { editCube, hasComments } from "../model/member-edit.ts";
import { cubesIn, findCube, membersOf, readModel, type Located } from "../model/model.ts";
import { isPersonal } from "../model/policy.ts";
import { runInCube } from "../model/publish.ts";
import { describedColumns, markedBySql, peersAround } from "../model/reads.ts";
import { peersFlag, readersOf } from "../model/visibility.ts";
import { optionalMarts, warehouseMarts } from "../model/warehouse.ts";
import { addMember, type Measure } from "../model/write.ts";
import type { Mart } from "../marts/dbt.ts";
import { calendarJoinOf, joinsAs, joinsCalendar } from "./calendar-join.ts";
import { checkOf } from "./change.ts";
import type { ReviewChange, ReviewDraft, ReviewPreviewResult } from "./review-draft.ts";

/** The review worked out and not yet made. */
export interface ReviewPlan extends ReviewChange {
  /** The file's text once changed. */
  readonly text: string;
  /** A query that makes Cube compile and run the cube, when it has something to run. */
  readonly check: CubeQuery | undefined;
}

const Dated = Type.Object({ date: Type.String() });

type Asked = ReviewDraft["columns"][number];

/** The fact as recorded once the review's own fields are laid over it. */
function mergedFact(was: ColumnFact | undefined, asked: Asked): ColumnFact {
  const {
    name,
    type,
    unique,
    relates_to: related,
  } = { ...was, ...asked, name: was?.name ?? asked.name };
  return {
    name,
    pii: asked.pii,
    ...(type === undefined ? {} : { type }),
    ...(unique === true ? { unique } : {}),
    ...(related === undefined || related === null ? {} : { relates_to: related }),
  };
}

function mustDiffer(columns: readonly Asked[]): void {
  const twice = columns.find(
    ({ name }, index) => columns.findIndex((each) => sameColumn(each.name, name)) !== index,
  );
  if (twice !== undefined) {
    throw invalidInput(`${twice.name} is reviewed twice. Say what it holds once.`);
  }
}

/** Throws where a column points at a cube the model lacks, or at its own. */
function mustRelate(model: readonly Located[], cube: string, asked: ReviewDraft["columns"]): void {
  for (const { name, relates_to: related } of asked) {
    if (related?.cube === cube) {
      throw invalidInput(`${name} can't point at its own cube, ${cube}.`);
    }
    if (related) {
      findCube(model, related.cube);
    }
  }
}

/** Throws where a review would call safe what dbt or the warehouse definition marks as personal. */
function mustKeepFlags(home: Located, described: Mart | undefined, facts: readonly ColumnFact[]) {
  const lifted = facts.filter(
    ({ name, pii }) =>
      !pii &&
      described?.columns.some((each) => each.pii === true && sameColumn(each.name, name)) === true,
  );
  if (lifted.length === 0) {
    return;
  }
  const names = lifted.map(({ name }) => name).join(", ");
  throw new CommandError(
    "conflict",
    warehouseMarts(home.cube).length > 0
      ? `The definition of ${home.cube.name} marks ${names} as personal data, which a review can't lift.`
      : `dbt marks ${names} of ${described?.name ?? home.cube.name} as personal data, which a review can't lift. Take the flag off with dbt.draft first.`,
  );
}

/** Throws where a review would call safe a column of a mart its SQL names that dbt marks personal. */
function mustKeepMarks({ cube }: Located, marts: readonly Mart[], facts: readonly ColumnFact[]) {
  for (const { name, pii } of facts) {
    const mart = pii ? undefined : markedBySql(cube, marts, name);
    if (mart !== undefined) {
      throw new CommandError(
        "conflict",
        `${cube.name}'s SQL reads ${mart}, and dbt marks ${name} there as personal data, which a review can't lift. Take the flag off with dbt.draft first, or, where the SQL returns something else by that name, rename it with cube.edit.`,
      );
    }
  }
}

interface Weighed {
  readonly home: Located;
  readonly model: readonly Located[];
  readonly described: Mart | undefined;
  readonly fact: ColumnFact;
  readonly was: ColumnFact | undefined;
}

/** Members that show or count a column the review marks as personal data, with no flag of their own. */
function shownNotes({ home: { cube }, fact }: Weighed): string[] {
  const readers = readersOf(cube, fact.name);
  const open = membersOf(cube).filter(
    ({ name, meta }) => readers.includes(name) && !isPersonal(meta),
  );
  return open.length === 0
    ? []
    : [
        `${open.map(({ name }) => `${cube.name}.${name}`).join(", ")} already ${open.length === 1 ? "reads" : "read"} ${fact.name}, and this review doesn't hide ${open.length === 1 ? "it" : "them"}. Flag a dimension with dimension.draft and pii true, and change or remove a metric or segment.`,
      ];
}

/** What the person should know of a column the review says isn't personal data. */
function openNotes({ home: { cube }, model, fact, was }: Weighed): string[] {
  const flagged = membersOf(cube)
    .filter(({ name, meta }) => isPersonal(meta) && readersOf(cube, fact.name).includes(name))
    .map(({ name }) => `${cube.name}.${name}`);
  return [
    ...(was?.pii === true
      ? [
          `Takes the personal data mark off ${fact.name}, so new metrics, segments, and dimensions may show it. Check that the person asked for that.`,
        ]
      : []),
    ...(flagged.length === 0
      ? []
      : [
          `${flagged.join(", ")} still ${flagged.length === 1 ? "marks" : "mark"} ${fact.name} as personal data, so metrics and segments can't read it until dimension.draft with pii false takes that off.`,
        ]),
    ...(peersFlag(peersAround(model, cube), fact.name)
      ? [
          `Another cube on the same table marks ${fact.name} as personal data, so it stays personal here until that cube says otherwise.`,
        ]
      : []),
  ];
}

function typeNotes({ described, fact }: Weighed): string[] {
  const known = described?.columns.find(({ name }) => sameColumn(name, fact.name))?.type;
  return known === undefined ||
    fact.type === undefined ||
    known.toLowerCase() === fact.type.toLowerCase()
    ? []
    : [
        `${fact.name} is already described as ${known}, which Dipper keeps using, not ${fact.type}.`,
      ];
}

/** Warns when a recorded type changes which day the cube's date is on. */
function calendarNotes(
  context: Context,
  model: readonly Located[],
  marts: readonly Mart[],
  after: Located["cube"],
): string[] {
  const date = Value.Check(Dated, after.meta) ? after.meta.date : undefined;
  if (date === undefined || !joinsCalendar(after)) {
    return [];
  }
  const zone = { timezone: context.timezone, warehouse: context.cube.warehouse };
  const { sql } = calendarJoinOf(after, date, { model, marts, zone });
  return sql === undefined || joinsAs(after, sql)
    ? []
    : [
        `With these types, ${after.name}'s join to the calendar should read ${date} another way. After publishing, run cube.change with ${JSON.stringify({ cube: after.name, date })} so each row lands on its own day.`,
      ];
}

/** The cube, once Dipper can say what its columns are. */
function reviewable(model: readonly Located[], name: string): Located {
  const home = findCube(model, name);
  if (home.cube.extends !== undefined) {
    throw new CommandError(
      "conflict",
      `${name} takes its columns from ${home.cube.extends}, so review them there: run cube.review for ${home.cube.extends}.`,
    );
  }
  return home;
}

/** The change that records the review. Throws when it can't be made as asked. */
export async function planReview(context: Context, draft: ReviewDraft): Promise<ReviewPlan> {
  mustDiffer(draft.columns);
  const [model, marts] = await Promise.all([
    readModel(context.repoDir, context.modelEdits),
    optionalMarts(context.repoDir),
  ]);
  const home = reviewable(model, draft.cube);
  const { cube, file, text } = home;
  const now = recordedFacts(cube);
  const facts = draft.columns.map((asked) => {
    const was = now.find(({ name }) => sameColumn(name, asked.name));
    return { fact: mergedFact(was, asked), was };
  });
  const described = describedColumns(cube, marts);
  const given = facts.map(({ fact }) => fact);
  mustRelate(model, cube.name, draft.columns);
  mustKeepMarks(home, marts, given);
  mustKeepFlags(home, described, given);
  const raw = rawFacts(cube);
  const next = withFacts(raw, given);
  if (isDeepStrictEqual(next, raw)) {
    throw invalidInput(`${cube.name} already records exactly that, so there is nothing to change.`);
  }
  const changed = editCube(text, cube.name, { own: {}, meta: { [FACTS_KEY]: next } });
  const after = findCube(cubesIn(file, changed), cube.name).cube;
  const weighed = facts.map((each) => ({ ...each, home, model, described }));
  return {
    name: cube.name,
    file,
    columns: facts.map(({ fact, was }) => ({ ...fact, was: was ?? null })),
    warnings: [
      ...weighed.flatMap((each) => [
        ...(each.fact.pii ? shownNotes(each) : openNotes(each)),
        ...typeNotes(each),
      ]),
      ...calendarNotes(context, model, marts, after),
      ...(hasComments(text, cube.name, ["meta", FACTS_KEY])
        ? [
            `Publishing rewrites the ${FACTS_KEY} list of ${cube.name}, so the comments inside it are lost. Keep what they say in the cube's description if it matters.`,
          ]
        : []),
    ],
    text: changed,
    check: checkOf(cube, undefined),
  };
}

const ROWS = "dipper_rows";
const filledIn = (index: number): string => `dipper_filled_${String(index)}`;
const valuesIn = (index: number): string => `dipper_values_${String(index)}`;

/**
 * The private measures that count each reviewed column, and a unique one's distinct values. Each
 * count says what it counts, since Cube otherwise counts the key and skips rows without one.
 */
function measuresOf(columns: ReviewPlan["columns"]): Measure[] {
  return [
    { name: ROWS, sql: "1", type: "count" },
    ...columns.flatMap(({ name, unique }, index): Measure[] => [
      { name: filledIn(index), sql: name, type: "count" },
      ...(unique === true ? [{ name: valuesIn(index), sql: name, type: "count_distinct" }] : []),
    ]),
  ];
}

type Counted = Pick<ReviewPreviewResult, "rows" | "counts">;

/**
 * What Cube counts in each reviewed column, from a draft only this request can read. Its copy of
 * the cube has no access policy, so one that lists its members can't hide the counts.
 */
export async function countReview(context: Context, plan: ReviewPlan): Promise<Counted> {
  const { name: cube, file, columns } = plan;
  const measures = measuresOf(columns);
  const open = editCube(plan.text, cube, {
    own: { access_policy: undefined, public: undefined },
    meta: {},
  });
  const text = measures.reduce(
    (each, measure) => addMember(each, { cube, list: "measures" }, measure),
    open,
  );
  const { rows: found } = await withCubeDraft(context, { file, text }, async (connection) =>
    runInCube(context, connection, {
      what: `the reviewed columns of ${cube}`,
      done: "published",
      query: { measures: measures.map(({ name }) => `${cube}.${String(name)}`), limit: 1 },
    }),
  );
  const count = (measure: string): number => {
    const value = found[0]?.[`${cube}.${measure}`];
    if (typeof value !== "number") {
      throw new CommandError("upstream", "Cube didn't count the reviewed columns.");
    }
    return value;
  };
  return {
    rows: count(ROWS),
    counts: columns.map(({ name, unique }, index) => ({
      name,
      filled: count(filledIn(index)),
      ...(unique === true ? { values: count(valuesIn(index)) } : {}),
    })),
  };
}

/** Each column the review calls unique that repeats, in words. */
export const repeatedIn = ({ counts }: Counted, cube: string): string[] =>
  counts.flatMap(({ name, filled, values }) =>
    values === undefined || values === filled
      ? []
      : [
          `${name} isn't unique in ${cube}: its ${String(filled)} rows with a value hold ${String(values)} values. Review it again with unique false.`,
        ],
  );
