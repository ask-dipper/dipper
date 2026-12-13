import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { calendarJoinOf, withCalendarJoin } from "../cubes/calendar-join.ts";
import { CommandError } from "../errors.ts";
import { cubesIn } from "../model/model.ts";
import { repoText } from "../repo/files.ts";
import { fileLog } from "../repo/git.ts";
import type { Subject } from "../skills/delivered.ts";
import { renderDbt, renderCubes, type ReferenceFile } from "../skills/reference.ts";
import { referenceTarget } from "../skills/reference-target.ts";
import type { PublishedBy } from "./connector-schema.ts";
import type { Change } from "./model-schema.ts";

const Dated = Type.Object({ date: Type.String() });

/** A published cube can also have the exact join Dipper generates in the workspace’s time zone. */
function fittedCalendar(ctx: Context, { path, text }: ReferenceFile): string {
  if (!path.startsWith("model/cubes/")) {
    return text;
  }
  const zone = { timezone: ctx.timezone, warehouse: ctx.cube.warehouse };
  return cubesIn(path, text).reduce((body, { cube }) => {
    if (!Value.Check(Dated, cube.meta)) {
      return body;
    }
    const join = calendarJoinOf(cube, cube.meta.date, { model: [], marts: [], zone });
    return join.sql === undefined ? body : withCalendarJoin(body, cube, join.sql);
  }, text);
}

/** File names and comparison outcomes only. Client SQL, policies and settings are never listed. */
async function compare(ctx: Context, file: ReferenceFile): Promise<Change[]> {
  const actual = await repoText(ctx.repoDir, file.path);
  if (actual === undefined) {
    return [{ path: file.path, change: "Missing" }];
  }
  if (actual === file.text || actual === fittedCalendar(ctx, file)) {
    return [];
  }
  return [{ path: file.path, change: "Different" }];
}

export async function differences(ctx: Context, model: Subject): Promise<Change[] | undefined> {
  if (!model.installed) {
    return [];
  }
  try {
    const target = await referenceTarget(ctx, model.reference, undefined);
    const files = [
      ...renderDbt(model.reference, target),
      ...renderCubes(model.reference, target.marts),
    ];
    return (await Promise.all(files.map(async (file) => compare(ctx, file)))).flat();
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/** First publication is independent of the last person who changed the team’s copy. */
export async function firstPublisher(
  ctx: Context,
  model: Subject,
): Promise<PublishedBy | undefined> {
  if (!model.installed) {
    return undefined;
  }
  try {
    const changes = await Promise.all(
      model.models.map(async (path) => (await fileLog(ctx.repoDir, path)).at(-1)),
    );
    const first = changes
      .flatMap((entry) => (entry ? [entry] : []))
      .toSorted((a, b) => a.at.localeCompare(b.at))[0];
    return first === undefined ? undefined : { by: first.by, at: first.at };
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}
