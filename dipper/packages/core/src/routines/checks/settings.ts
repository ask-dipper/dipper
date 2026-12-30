// The check a person asks for, with its preset written out as the SQL a routine keeps
// (concept/alerts.md#the-check).
import { nameInWords } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { visibleMeta } from "../../cube/request.ts";
import { formatOf, titleOf } from "../../cube/wording.ts";
import { CommandError, ifRefused } from "../../errors.ts";
import { checkMembers, runCheck } from "./check.ts";
import { dataUntil, NEW_DATA_SQL } from "./new-data.ts";
import { columnsIn, presetIn, presetName, presetSql, type Preset } from "./preset.ts";
import type { CheckChanges, CheckData, CheckQuery, CheckReads, RoutineCheck } from "./schema.ts";

interface Condition {
  readonly sql?: string | undefined;
  readonly preset?: Preset | undefined;
  readonly newData?: true | undefined;
}

/**
 * The check's SQL. Undefined when none was given. Throws for more than one, and for a preset on a
 * measure the query doesn't name. Only a run can say which columns copied data has.
 */
export function checkSql(
  { query }: CheckReads,
  { sql, preset, newData }: Condition,
): string | undefined {
  if ([sql, preset, newData].filter((each) => each !== undefined).length > 1) {
    throw new CommandError(
      "invalid_input",
      "Give the check as one of preset, sql or newData, not more.",
    );
  }
  if (newData === true) {
    return NEW_DATA_SQL;
  }
  if (preset === undefined) {
    return sql;
  }
  const { measure, threshold } = preset;
  const named = typeof threshold === "number" ? [measure] : [measure, threshold.target];
  const missing = query && named.find((name) => query.measures?.includes(name) !== true);
  if (missing !== undefined) {
    throw new CommandError(
      "invalid_input",
      `The preset names ${missing}, which isn't in the query's measures. Add it there first.`,
    );
  }
  return presetSql(preset);
}

/** What a kept check reads: one of the two. */
type OneRead = { readonly query: CheckQuery } | { readonly data: CheckData };

/** What the check reads once the settings given replace the earlier ones: a query or data. */
function readsOf({ query, data }: CheckReads, before: CheckReads): OneRead {
  const given = query !== undefined || data !== undefined;
  if (query !== undefined && data !== undefined) {
    throw new CommandError("invalid_input", "Give the check a query or data, not both.");
  }
  const reads = given ? { query, data } : before;
  if (reads.data !== undefined) {
    return { data: reads.data };
  }
  if (reads.query !== undefined) {
    return { query: reads.query };
  }
  throw new CommandError(
    "invalid_input",
    "Give the check a query, or data from routine.from_dataset.",
  );
}

/** Refuses to repeat or clear a check on new data, which is over as soon as it is true. */
function checkOptions({ options }: Pick<RoutineCheck, "options">): void {
  if (options.repeatEveryHours !== undefined || options.notifyWhenClear === true) {
    throw new CommandError(
      "invalid_input",
      "A check on new data is true once for each load, so it can't repeat while true or tell you when it clears.",
    );
  }
}

/** The settings that aren't what it reads or its condition: those given over the earlier ones. */
function otherSettings(given: CheckChanges, before: Partial<RoutineCheck>) {
  const { preset: _preset, sql: _sql, newData: _new, query: _query, data: _data, ...now } = given;
  const { channel = "both", note = null, options = {}, app = null } = before;
  return { ...{ channel, note, options, app }, ...now };
}

/** The condition given, or the earlier one. */
function conditionOf(reads: CheckReads, given: CheckChanges, before: Partial<RoutineCheck>) {
  const chosen = checkSql(reads, given);
  const sql = chosen ?? before.sql;
  if (sql === undefined) {
    throw new CommandError(
      "invalid_input",
      "Give the check a condition, as preset, sql or newData.",
    );
  }
  const asked = chosen === undefined ? before.newData : given.newData;
  return { sql, onNewData: asked !== undefined };
}

/**
 * The check as its routine keeps it: a new one, or an earlier one with the settings given. A new
 * query or condition runs once as the person, and one that fails is refused.
 */
export async function validCheck(
  context: Context,
  given: CheckChanges,
  earlier?: RoutineCheck | null,
): Promise<RoutineCheck> {
  const before: Partial<RoutineCheck> = earlier ?? {};
  const reads = readsOf(given, before);
  const { sql, onNewData } = conditionOf(reads, given, before);
  const kept = { ...otherSettings(given, before), ...reads, sql };
  if (onNewData) {
    checkOptions(kept);
  }
  const same = given.query === undefined && given.data === undefined && sql === before.sql;
  if (same && onNewData === (before.newData !== undefined)) {
    return { ...kept, ...(before.newData && { newData: before.newData }) };
  }
  // What is there now isn't new, so only a later load makes it true.
  const newData = onNewData ? { since: await dataUntil(context, checkMembers(reads)) } : undefined;
  await runCheck(context, { ...reads, sql });
  return { ...kept, ...(newData && { newData }) };
}

/** The preset as a sentence in the measure's own title and format, or undefined when Cube has no such measure. */
async function presetWords(context: Context, preset: Preset): Promise<string | undefined> {
  const { cubes } = await visibleMeta(context);
  const measure = cubes.flatMap((cube) => cube.measures).find((m) => m.name === preset.measure);
  return measure && presetName(preset, titleOf(measure), formatOf(measure));
}

/** A measure Cube doesn't have, such as a column of copied data, in words. A member keeps its name. */
const wordsFor = (measure: string): string =>
  measure.includes(".") ? measure : nameInWords(measure);

/** What a routine with the preset is called when nobody named it. */
export async function nameFrom(context: Context, preset: Preset): Promise<string> {
  const words = await presetWords(context, preset);
  return (words ?? presetName(preset, wordsFor(preset.measure))).slice(0, 120);
}

/**
 * What a check watches for in words, such as "Conversion rate falls below 2%". Undefined for SQL
 * somebody wrote, and when Cube can't be asked, so a routine can always be read.
 */
export async function checkInWords(
  context: Context,
  { sql, query, newData }: Pick<RoutineCheck, "sql" | "query" | "newData">,
): Promise<string | undefined> {
  if (newData !== undefined) {
    return "New data comes in";
  }
  if (query === undefined) {
    const watched = presetIn(sql, columnsIn(sql));
    return watched && presetName(watched, wordsFor(watched.measure));
  }
  const preset = presetIn(sql, query.measures);
  return preset && presetWords(context, preset).catch(ifRefused(undefined, "upstream"));
}
