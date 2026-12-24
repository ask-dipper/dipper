// The alert a person asks for, with its preset check and plain schedule written out as the SQL and
// the cron line an alert keeps (concept/alerts.md#the-check).
import type { Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { titleOf } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";
import { cronOf, type PlainSchedule } from "../schedule/plain.ts";
import { presetName, presetSql, type Preset } from "./preset.ts";
import type { AlertQuery } from "./schema.ts";

/** The check a person gave: its SQL, or a preset Dipper writes the SQL for. */
export interface AskedCheck {
  readonly sql?: string | undefined;
  readonly preset?: Preset | undefined;
}

/**
 * The check's SQL. Undefined when neither was given. Throws for both, and for a preset on a
 * measure the query doesn't name.
 */
export function checkSql(query: AlertQuery, { sql, preset }: AskedCheck): string | undefined {
  if (preset === undefined) {
    return sql;
  }
  if (sql !== undefined) {
    throw new CommandError("invalid_input", "Give the check as preset or as sql, not both.");
  }
  const { measure, threshold } = preset;
  const named = typeof threshold === "number" ? [measure] : [measure, threshold.target];
  const missing = named.find((name) => query.measures?.includes(name) !== true);
  if (missing !== undefined) {
    throw new CommandError(
      "invalid_input",
      `The preset names ${missing}, which isn't in the query's measures. Add it there first.`,
    );
  }
  return presetSql(preset);
}

/** The cron line, written as given or worked out from plain choices. */
export const cronLine = (schedule: string | PlainSchedule): string =>
  typeof schedule === "string" ? schedule.trim() : cronOf(schedule);

/** The alert's name: the one given, or what its preset checks, in the measure's own title. */
export async function alertName(
  context: Context,
  name: string | undefined,
  preset: Preset | undefined,
): Promise<string> {
  if (name !== undefined) {
    return name.trim();
  }
  if (preset === undefined) {
    throw new CommandError("invalid_input", "Give the alert a name.");
  }
  const { cubes } = await visibleMeta(context);
  const measure = cubes.flatMap((cube) => cube.measures).find((m) => m.name === preset.measure);
  const title = measure === undefined ? preset.measure : titleOf(measure);
  return presetName(preset, title, measure?.format).slice(0, 120);
}
