// A cube file as a client's repo holds it once Dipper has published it: each cube with a date
// joins the calendar cube (cubes/calendar-join.ts). A plugin's reference files have no such join,
// since Dipper writes it for the client's time zone when the cube is published.
import Type from "typebox";
import { Value } from "typebox/value";
import { calendarJoinOf, withCalendarJoin } from "../cubes/calendar-join.ts";
import { cubesIn } from "../model/model.ts";

const Dated = Type.Object({ date: Type.String() });
const ZONE = { timezone: "America/New_York", warehouse: "duckdb" } as const;

/** The file at `path` with the calendar join Dipper writes for Acme, when it is a cube's file. */
export function onCalendar(path: string, text: string): string {
  if (!path.startsWith("model/cubes/")) {
    return text;
  }
  return cubesIn(path, text).reduce((joined, { cube }) => {
    if (!Value.Check(Dated, cube.meta)) {
      return joined;
    }
    const { sql } = calendarJoinOf(cube, cube.meta.date, { model: [], marts: [], zone: ZONE });
    return sql === undefined ? joined : withCalendarJoin(joined, cube, sql);
  }, text);
}
