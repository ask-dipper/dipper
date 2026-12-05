// Join and calendar-join validation for Cube YAML authoring: refuses broken/hand-edited calendar
// joins, auto-syncs calendar joins via datedCube on date/date-SQL/key changes, preserves
// unchanged non-calendar joins, validates added/changed join SQL & types, and guards removals.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError, invalidInput } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import { usesOfBoth } from "../metrics/uses-across.ts";
import { cubesIn, findCube, type Located, type ModelCube } from "../model/model.ts";
import { CALENDAR, isCalendar, withCalendarCube } from "./calendar-file.ts";
import { calendarJoinOf, datedCube, type Dated } from "./calendar-join.ts";
import { mustBeJoinable, validateJoinPairs, type JoinColumns, type JoinPlan } from "./join.ts";
import { reach } from "./joined.ts";

export interface ValidatedJoins {
  readonly text: string;
  readonly after: ModelCube;
  readonly beside: Dated["beside"];
  readonly onCalendar: boolean;
  readonly joinPlans: readonly JoinPlan[];
  readonly warnings: readonly string[];
}

const DatedMeta = Type.Object({ date: Type.String() });
const LEFT_FIRST =
  /^\{CUBE\}\.([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\{([a-z][a-z0-9_]*)\}\.([A-Za-z_][A-Za-z0-9_]*)$/;
const RIGHT_FIRST =
  /^\{([a-z][a-z0-9_]*)\}\.([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\{CUBE\}\.([A-Za-z_][A-Za-z0-9_]*)$/;

export const dateNameOf = (cube: ModelCube | undefined): string | undefined =>
  cube !== undefined && Value.Check(DatedMeta, cube.meta) ? cube.meta.date : undefined;

const hasPrimaryKey = (cube: ModelCube | undefined): boolean =>
  (cube?.dimensions ?? []).some(({ primary_key: key }) => key === true);

const findJoin = (cube: ModelCube | undefined, name: string) =>
  (cube?.joins ?? []).find((join) => join.name === name);

const dateSqlOf = (cube: ModelCube | undefined, date: string | undefined): string | undefined =>
  date === undefined
    ? undefined
    : (cube?.dimensions ?? []).find((dim) => dim.name === date)?.sql?.trim();

function shouldSyncCalendar(input: {
  readonly before: ModelCube | undefined;
  readonly after: ModelCube;
  readonly beforeCal: ReturnType<typeof findJoin>;
  readonly afterCal: ReturnType<typeof findJoin>;
  readonly sourceChanged: boolean;
}): boolean {
  const { before, after, beforeCal, afterCal, sourceChanged } = input;
  const beforeDate = dateNameOf(before);
  const afterDate = dateNameOf(after);
  if (before === undefined) {
    return afterDate !== undefined;
  }
  if (beforeDate !== afterDate) {
    return true;
  }
  if (afterDate === undefined) {
    return false;
  }
  if (sourceChanged) {
    return true;
  }
  if (dateSqlOf(before, beforeDate) !== dateSqlOf(after, afterDate)) {
    return true;
  }
  if (hasPrimaryKey(before) !== hasPrimaryKey(after)) {
    return true;
  }
  return beforeCal !== undefined && afterCal === undefined
    ? (() => {
        throw invalidInput(
          `Dipper manages ${after.name}'s join to ${CALENDAR} from meta.date; remove meta.date instead of deleting the calendar join.`,
        );
      })()
    : false;
}

function matchesBeforeCalendar(
  before: ModelCube | undefined,
  afterCal: NonNullable<ReturnType<typeof findJoin>>,
): boolean {
  const beforeCal = findJoin(before, CALENDAR);
  return (
    beforeCal !== undefined &&
    (afterCal.sql ?? "").trim() === (beforeCal.sql ?? "").trim() &&
    afterCal.relationship === beforeCal.relationship
  );
}

function expectedCalendarSqlMatches(
  context: Context,
  input: {
    readonly after: ModelCube;
    readonly afterCal: NonNullable<ReturnType<typeof findJoin>>;
    readonly otherModel: readonly Located[];
    readonly marts: readonly Mart[];
  },
): boolean {
  const { after, afterCal, otherModel, marts } = input;
  const afterDate = dateNameOf(after);
  if (afterDate === undefined) {
    return false;
  }
  const zone = { timezone: context.timezone, warehouse: context.cube.warehouse };
  const expected = calendarJoinOf(after, afterDate, { model: otherModel, marts, zone });
  return (
    expected.sql !== undefined &&
    (afterCal.sql ?? "").trim() === expected.sql.trim() &&
    afterCal.relationship === "many_to_one"
  );
}

function checkCalendarJoinSyntax(
  context: Context,
  input: {
    readonly before: ModelCube | undefined;
    readonly after: ModelCube;
    readonly otherModel: readonly Located[];
    readonly marts: readonly Mart[];
  },
): void {
  const { before, after, otherModel, marts } = input;
  const afterCal = findJoin(after, CALENDAR);
  if (afterCal === undefined) {
    return;
  }
  if (afterCal.sql?.includes("{calendar.date_key}") === true) {
    throw invalidInput(
      "Calendar join must reference {calendar}.date_key (the raw column), not {calendar.date_key}, or omit the calendar join so Dipper writes it from meta.date.",
    );
  }
  if (matchesBeforeCalendar(before, afterCal)) {
    return;
  }
  if (!expectedCalendarSqlMatches(context, { after, afterCal, otherModel, marts })) {
    throw invalidInput(
      `Dipper writes ${after.name}'s join to ${CALENDAR} from meta.date. Omit or keep the Dipper-written join instead of hand-editing it.`,
    );
  }
}

async function syncCalendarJoin(
  context: Context,
  input: {
    readonly file: string;
    readonly text: string;
    readonly before: ModelCube | undefined;
    readonly after: ModelCube;
    readonly otherModel: readonly Located[];
    readonly marts: readonly Mart[];
    readonly sourceChanged: boolean;
  },
): Promise<{
  readonly text: string;
  readonly after: ModelCube;
  readonly beside: Dated["beside"];
  readonly onCalendar: boolean;
  readonly warnings: readonly string[];
}> {
  const { file, text, before, after, otherModel, marts, sourceChanged } = input;
  const calendarCube = otherModel.find(({ cube }) => cube.name === CALENDAR)?.cube;
  const dipperOwns = calendarCube === undefined || isCalendar(calendarCube);
  const afterCal = findJoin(after, CALENDAR);
  if (!dipperOwns) {
    return { text, after, beside: [], onCalendar: false, warnings: [] };
  }
  checkCalendarJoinSyntax(context, { before, after, otherModel, marts });
  const beforeCal = findJoin(before, CALENDAR);
  if (!shouldSyncCalendar({ before, after, beforeCal, afterCal, sourceChanged })) {
    const beside = afterCal === undefined ? [] : await withCalendarCube(context, otherModel);
    return { text, after, beside, onCalendar: afterCal !== undefined, warnings: [] };
  }
  const dated = await datedCube(context, {
    text,
    cube: after,
    date: dateNameOf(after),
    model: otherModel,
  });
  const updated =
    cubesIn(file, dated.text).find(({ cube }) => cube.name === after.name)?.cube ?? after;
  const warnings = dated.reason === undefined ? [] : [dated.reason];
  return {
    text: dated.text,
    after: updated,
    beside: dated.beside,
    onCalendar: dated.joined,
    warnings,
  };
}

function parseEqualityClause(clause: string, target: string): JoinColumns {
  const trimmed = clause.trim();
  const left = LEFT_FIRST.exec(trimmed);
  if (left !== null && left[2] === target) {
    return { column: left[1] ?? "", toColumn: left[3] ?? "", related: false };
  }
  const right = RIGHT_FIRST.exec(trimmed);
  if (right !== null && right[1] === target) {
    return { column: right[3] ?? "", toColumn: right[2] ?? "", related: false };
  }
  throw invalidInput(
    `Join to ${target} must use equality over dbt columns ({CUBE}.col = {${target}}.to_col), optionally joined with AND.`,
  );
}

function parseJoinSql(sql: string | undefined, target: string): JoinColumns[] {
  if (sql === undefined || sql.trim() === "") {
    throw invalidInput(`Join to ${target} needs sql.`);
  }
  return sql.split(/\s+AND\s+/i).map((clause) => parseEqualityClause(clause, target));
}

function validateNonCalendarJoin(
  context: Context,
  input: {
    readonly home: Located;
    readonly otherModel: readonly Located[];
    readonly marts: readonly Mart[];
    readonly join: NonNullable<ModelCube["joins"]>[number];
  },
): JoinPlan {
  const { home, otherModel, marts, join } = input;
  if (join.name === home.cube.name) {
    throw invalidInput("A cube isn't joined to itself.");
  }
  const other = findCube(otherModel, join.name);
  mustBeJoinable(home.cube, other.cube, true);
  if (!hasPrimaryKey(home.cube)) {
    throw invalidInput(`${home.cube.name} needs a primary_key dimension to join ${join.name}.`);
  }
  if (join.relationship !== "many_to_one" && join.relationship !== "one_to_one") {
    throw invalidInput(
      `Join from ${home.cube.name} to ${join.name} must use relationship many_to_one or one_to_one.`,
    );
  }
  const pairs = parseJoinSql(join.sql, join.name);
  const plan = validateJoinPairs(
    context,
    { home, other, marts },
    { pairs, relationship: join.relationship },
  );
  return { ...plan, text: home.text };
}

async function checkRemovedJoins(
  context: Context,
  input: {
    readonly file: string;
    readonly before: ModelCube | undefined;
    readonly after: ModelCube;
    readonly beforeFileText: string | undefined;
    readonly otherModel: readonly Located[];
  },
): Promise<void> {
  const { file, before, after, beforeFileText, otherModel } = input;
  if (before === undefined || beforeFileText === undefined) {
    return;
  }
  const afterNames = new Set((after.joins ?? []).map(({ name }) => name));
  const removed = (before.joins ?? []).filter(
    ({ name }) => name !== CALENDAR && !afterNames.has(name),
  );
  if (removed.length === 0) {
    return;
  }
  const publishedModel = [...otherModel, { file, text: beforeFileText, cube: before }];
  for (const join of removed) {
    const uses = await usesOfBoth(context, publishedModel, {
      left: reach(publishedModel, before.name, "to"),
      right: reach(publishedModel, join.name, "from"),
    });
    if (uses.length > 0) {
      throw new CommandError(
        "conflict",
        `The join from ${before.name} to ${join.name} is used by ${uses.join(", ")}. Remove or update those uses first.`,
      );
    }
  }
}

function isUnchangedJoin(
  before: ModelCube | undefined,
  join: NonNullable<ModelCube["joins"]>[number],
): boolean {
  const prev = findJoin(before, join.name);
  return (
    prev !== undefined &&
    prev.relationship === join.relationship &&
    (prev.sql ?? "").trim() === (join.sql ?? "").trim()
  );
}

/** Validates joins, auto-syncs the Dipper calendar join, and guards removed in-use joins. */
export async function validateCubeYamlJoins(
  context: Context,
  input: {
    readonly file: string;
    readonly text: string;
    readonly before: ModelCube | undefined;
    readonly after: ModelCube;
    readonly beforeFileText: string | undefined;
    readonly otherModel: readonly Located[];
    readonly marts: readonly Mart[];
    readonly sourceChanged: boolean;
  },
): Promise<ValidatedJoins> {
  const { file, text, before, after, beforeFileText, otherModel, marts, sourceChanged } = input;
  const joinNames = (after.joins ?? []).map(({ name }) => name);
  if (new Set(joinNames).size !== joinNames.length) {
    throw invalidInput(`Cube ${after.name} joins the same target cube more than once.`);
  }
  await checkRemovedJoins(context, { file, before, after, beforeFileText, otherModel });
  const synced = await syncCalendarJoin(context, {
    file,
    text,
    before,
    after,
    otherModel,
    marts,
    sourceChanged,
  });
  const home: Located = { file, text: synced.text, cube: synced.after };
  const changedJoins = (synced.after.joins ?? []).filter(
    (join) => join.name !== CALENDAR && (sourceChanged || !isUnchangedJoin(before, join)),
  );
  const joinPlans = changedJoins.map((join) =>
    validateNonCalendarJoin(context, { home, otherModel, marts, join }),
  );
  return {
    text: synced.text,
    after: synced.after,
    beside: synced.beside,
    onCalendar: synced.onCalendar,
    joinPlans,
    warnings: [...synced.warnings, ...joinPlans.flatMap((plan) => plan.warnings)],
  };
}
