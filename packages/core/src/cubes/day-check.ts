// `dipper validate` on the Cube model's dates (docs/cube-conventions.md#connection): a time
// dimension that reads a date column as it is lands each day on the day before in a time zone
// behind UTC, since Cube reads the date as midnight UTC. A cube Dipper adds reads the day's start instead
// (day-sql.ts); this finds the ones written another way, and says what to write.
import { CommandError } from "../errors.ts";
import type { FileReport } from "../repo/files.ts";
import { readRelations, type Mart } from "../marts/dbt.ts";
import { readModel, type Located } from "../model/model.ts";
import { isDateOnly, timeSqlOf, type DayZone } from "./day-sql.ts";
import { columnsOf } from "./reads.ts";

/** True when the zone's clocks are behind UTC for part of the year, where midnight UTC is the day before. */
export function behindUtc(timezone: string): boolean {
  const format = new Intl.DateTimeFormat("en-US", { timeZone: timezone, day: "numeric" });
  return ["2026-01-01T00:00:00Z", "2026-07-01T00:00:00Z"].some(
    (instant) => format.format(new Date(instant)) !== "1",
  );
}

/** The warning for each time dimension of the cube that reads a date column as it is. */
export function cubeWarnings({ cube }: Located, marts: readonly Mart[], zone: DayZone): string[] {
  const mart = columnsOf(cube, marts);
  return (cube.dimensions ?? []).flatMap(({ name, sql = "", type }) => {
    const read = sql.trim().replace(/^\{CUBE\}\./, "");
    const column = mart?.columns.find((each) => each.name === read);
    if (type !== "time" || column === undefined || !isDateOnly(column)) {
      return [];
    }
    return [
      `${cube.name}.${name} reads ${column.name}, a date, as midnight UTC, so in ${zone.timezone} each day lands on the day before. Make its sql ${timeSqlOf(column, zone)}.`,
    ];
  });
}

/** One report per model file with a time dimension that shifts its days. */
export async function dayWarnings(repoDir: string, zone: DayZone): Promise<FileReport[]> {
  if (!behindUtc(zone.timezone)) {
    return [];
  }
  let model: Located[];
  let marts: Mart[];
  try {
    [model, marts] = await Promise.all([readModel(repoDir), readRelations(repoDir)]);
  } catch (error) {
    // Without a dbt project or with a model Dipper can't read, it can't tell a date column.
    if (error instanceof CommandError) {
      return [];
    }
    throw error;
  }
  const byFile = new Map<string, string[]>();
  for (const located of model) {
    const found = cubeWarnings(located, marts, zone);
    if (found.length > 0) {
      byFile.set(located.file, [...(byFile.get(located.file) ?? []), ...found]);
    }
  }
  return [...byFile].map(([file, warnings]) => ({ file, problems: [], warnings }));
}
