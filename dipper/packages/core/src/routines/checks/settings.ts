// The check a person asks for, with its preset written out as the SQL a routine keeps
// (concept/alerts.md#the-check).
import { nameInWords } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { visibleMeta } from "../../cube/request.ts";
import { formatOf, titleOf } from "../../cube/wording.ts";
import { CommandError, ifRefused } from "../../errors.ts";
import { runCheck } from "./check.ts";
import { columnsIn, presetIn, presetName, presetSql, type Preset } from "./preset.ts";
import type { CheckChanges, CheckData, CheckQuery, CheckReads, RoutineCheck } from "./schema.ts";

/**
 * The check's SQL. Undefined when neither was given. Throws for both, and for a preset on a
 * measure the query doesn't name. Only a run can say which columns copied data has.
 */
export function checkSql(
  { query }: CheckReads,
  { sql, preset }: { readonly sql?: string | undefined; readonly preset?: Preset | undefined },
): string | undefined {
  if (preset === undefined) {
    return sql;
  }
  if (sql !== undefined) {
    throw new CommandError("invalid_input", "Give the check as preset or as sql, not both.");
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

/**
 * The check as its routine keeps it: a new one, or an earlier one with the settings given. A new
 * query or condition runs once as the person, and one that fails is refused.
 */
export async function validCheck(
  context: Context,
  given: CheckChanges,
  before?: RoutineCheck | null,
): Promise<RoutineCheck> {
  const { preset, sql: asked, query, data, ...settings } = given;
  const { query: earlierQuery, data: earlierData, ...earlier } = before ?? {};
  const kept = {
    channel: "both",
    note: null,
    options: {},
    app: null,
    ...earlier,
    ...settings,
  } as const;
  const reads = readsOf({ query, data }, { query: earlierQuery, data: earlierData });
  const sql = checkSql(reads, { preset, sql: asked }) ?? before?.sql;
  if (sql === undefined) {
    throw new CommandError("invalid_input", "Give the check a condition, as preset or as sql.");
  }
  if (sql !== before?.sql || query !== undefined || data !== undefined) {
    await runCheck(context, { ...reads, sql });
  }
  return { ...kept, ...reads, sql };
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
  { sql, query }: Pick<RoutineCheck, "sql" | "query">,
): Promise<string | undefined> {
  if (query === undefined) {
    const watched = presetIn(sql, columnsIn(sql));
    return watched && presetName(watched, wordsFor(watched.measure));
  }
  const preset = presetIn(sql, query.measures);
  return preset && presetWords(context, preset).catch(ifRefused(undefined, "upstream"));
}
