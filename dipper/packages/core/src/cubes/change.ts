// Changing a cube's own title, description, icon, date, sources, lookups, mart, table, and key
// (concept/metrics.md#changing-a-cube). A lookup never repeats a row, and a new mart or key is
// counted by Cube first where dbt doesn't test it, so it is one step: the file is planned, Cube runs the cube from a draft the live model
// never holds, and the change commits as the person.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { refuseUsedJoin } from "../model-uses.ts";
import { editCube } from "../model/member-edit.ts";
import {
  cubesIn,
  findCube,
  readModel,
  runnableMemberOf,
  runnableMembersOf,
  type Located,
  type ModelCube,
} from "../model/model.ts";
import { ICON_NAME, isIconName } from "@dipper/contracts";
import { MODEL_NAME, SOURCE_NAME } from "../model/names.ts";
import { writeChecked } from "../model/publish.ts";
import { ADDED_CALENDAR } from "./calendar-file.ts";
import { CALENDAR } from "../cube/built-in.ts";
import { datedCube, type Dated } from "./calendar-join.ts";
import { ADDED_COVERAGE, withCoverageCube } from "./coverage-file.ts";
import { planLookupChange, type LookupChange } from "./lookup-change.ts";
import { CubeDetails } from "./change-result.ts";
import { lookupsInput } from "../model/lookups.ts";
import { lookupRepeats } from "./preview.ts";
import { countKey } from "./key-count.ts";
import { planReading, type ReadingChange } from "./reading-change.ts";
import { tablesOf } from "../model/reads.ts";
import { keyInput, tableInput } from "./draft.ts";
import { Fields } from "./edit-diff.ts";

/** What to change. A key left out stays as it is. */
export const CubeChange = Type.Object(
  {
    cube: Type.String({
      pattern: MODEL_NAME,
      description: "The cube's name in queries, such as orders.",
    }),
    title: CubeDetails.properties.title,
    description: CubeDetails.properties.description,
    icon: Type.Optional(
      Type.Union([Type.String({ pattern: ICON_NAME, maxLength: 60 }), Type.Null()], {
        description:
          "A Lucide icon's name that says what the cube's rows are, such as shopping-cart for orders or users for customers. Null takes it off, and the cube then shows a box.",
      }),
    ),
    date: Type.Optional(
      Type.Union([Type.String({ pattern: MODEL_NAME }), Type.Null()], {
        description:
          "The cube's time dimension its metrics are counted by, by its name in the cube, such as ordered_at. Dipper joins the cube to the calendar cube on it, so views and queries can read the cube by the calendar's day: giving the date the cube already has writes a join it lacks or rewrites one that is out of date, and the result's calendar says what was done. Null takes the date and the join off only if nothing reads across the join, and the cube's metrics then have no Home tiles.",
      }),
    ),
    sources: Type.Optional(
      Type.Array(Type.String({ pattern: SOURCE_NAME }), {
        maxItems: 30,
        description:
          "The sources the cube's mart is built from, in full: they replace the ones it has. Use their names in source.list, such as shopify_orders, or veracore.<connection> for one with named connections. None takes them off. Without them, or with a client's own pipe among them, the cube shows no freshness.",
      }),
    ),
    primary_key: Type.Optional(
      keyInput(
        "The cube's new key: the column of its mart that is different on every row, or the columns that are together. The dimension that reads the one column becomes the key, or Dipper adds a hidden one. Cube counts a key dbt doesn't test before the change is written.",
      ),
    ),
    mart: Type.Optional(
      Type.String({
        pattern: MODEL_NAME,
        description:
          "The dbt mart, seed, or snapshot the cube reads instead, as mart.list names it. Every column the cube's members read must be one of its columns. For a cube on one mart by its table, with no lookups, or with SQL of its own written by hand: there it names the mart whose columns that SQL returns, which the SQL keeps, so Dipper can add the cube's dimensions and joins. Give no table with it then.",
      }),
    ),
    table: Type.Optional(
      tableInput(
        "The mart's table as Cube reads it, ending in the mart's name. Left out with mart, Dipper names it the way the model's other cubes name theirs.",
      ),
    ),
    lookups: Type.Optional(
      lookupsInput(
        " In full: they replace the cube's lookups. None takes them off, and the cube reads its mart's table alone again. A lookup column a dimension, metric, or segment reads can't be taken away. Only for a cube on a dbt mart by its table, or one Dipper wrote with lookups: SQL written by hand joins its lookups itself, and cube.edit changes it.",
      ),
    ),
  },
  { additionalProperties: false },
);
export type CubeChange = Static<typeof CubeChange>;

const Sources = Type.Array(Type.String());

/** What the cube's meta says now. People write it by hand, so a key of another shape reads as none. */
function metaOf(meta: unknown): Pick<CubeDetails, "icon" | "date" | "sources"> {
  const { icon, date, sources } = Value.Check(Fields, meta) ? meta : {};
  return {
    ...(typeof icon === "string" ? { icon } : {}),
    ...(typeof date === "string" ? { date } : {}),
    ...(Value.Check(Sources, sources) ? { sources } : {}),
  };
}

/** The dimension's name, when the cube has it and it is a time. Throws otherwise. */
function timeDimension(cube: ModelCube, name: string): string {
  const dimension = (cube.dimensions ?? []).find((each) => each.name === name);
  if (dimension === undefined) {
    throw new CommandError("invalid_input", `${cube.name} has no dimension named ${name}.`);
  }
  if (dimension.type !== "time") {
    throw new CommandError(
      "invalid_input",
      `${cube.name}.${name} isn't a time dimension, so the cube's metrics can't be counted by it.`,
    );
  }
  return name;
}

/** The value to set for a key: as it is when left out, undefined to take it off. */
const kept = <T>(asked: T | null | undefined, now: T | undefined): T | undefined =>
  asked === undefined ? now : (asked ?? undefined);

/** A change worked out and not yet made. */
interface Planned {
  readonly file: string;
  readonly text: string;
  readonly details: CubeDetails;
  readonly check: CubeQuery | undefined;
  /** The cube's table, as the model names it. */
  readonly table: string | undefined;
  /** The lookups as changed, when the change gives them. */
  readonly lookups: LookupChange | undefined;
  /** The mart, table, and key as changed, when the change gives any. */
  readonly reading: ReadingChange | undefined;
  /** The calendar cube's file, when the change brings it into the model. */
  readonly beside: Dated["beside"];
}

/** The cube's title, description, icon, date, and sources once changed. Undefined is none. */
interface Said {
  readonly title: string | undefined;
  readonly description: string | undefined;
  readonly icon: string | undefined;
  readonly date: string | undefined;
  readonly sources: string[] | undefined;
}

function saidOf(cube: ModelCube, change: CubeChange): Said {
  const meta = metaOf(cube.meta);
  const date = kept(change.date, meta.date);
  const listed = kept(change.sources, meta.sources) ?? [];
  return {
    title: kept(change.title, cube.title),
    description: kept(change.description, cube.description),
    icon: kept(change.icon, meta.icon),
    // A date that stays is taken as the model has it. One that is asked for is checked.
    date: change.date === undefined || date === undefined ? date : timeDimension(cube, date),
    sources: listed.length === 0 ? undefined : [...new Set(listed)],
  };
}

/** A runnable member of the cube, grouped by its date when checking a metric. */
export function checkOf(cube: ModelCube, date: string | undefined): CubeQuery | undefined {
  const check = runnableMemberOf(cube);
  return check?.measures && date !== undefined
    ? { ...check, timeDimensions: [{ dimension: `${cube.name}.${date}`, granularity: "month" }] }
    : check;
}

/** Every metric of the cube, or its dimensions where it has none, so Cube reads each column. */
function everyMember(cube: ModelCube): CubeQuery | undefined {
  const measures = runnableMembersOf(cube, "measures");
  if (measures.length > 0) {
    return { measures, limit: 1 };
  }
  const dimensions = runnableMembersOf(cube, "dimensions");
  return dimensions.length === 0 ? undefined : { dimensions, limit: 1 };
}

/** The lookups as asked. Throws when the change also gives a mart, which lookups would read. */
async function lookupsOf(
  context: Context,
  { model, home }: { model: readonly Located[]; home: Located },
  change: CubeChange,
): Promise<LookupChange | undefined> {
  if (change.lookups === undefined) {
    return undefined;
  }
  if (change.mart !== undefined || change.table !== undefined) {
    throw new CommandError(
      "invalid_input",
      "Change the cube's lookups or its mart, not both at once.",
    );
  }
  return planLookupChange(context, model, home, change.lookups);
}

async function planChange(context: Context, change: CubeChange): Promise<Planned> {
  const model = await readModel(context.repoDir);
  const home = findCube(model, change.cube);
  const { cube, file, text } = home;
  const lookups = await lookupsOf(context, { model, home }, change);
  const { title, description, icon, date, sources } = saidOf(cube, change);
  // An icon written by hand that isn't an icon's name stays in the file and isn't told as set,
  // as cube.list doesn't show it.
  const shown = icon !== undefined && isIconName(icon) ? icon : undefined;
  const said = Object.entries({ title, description, icon: shown, date, sources }).filter(
    ([, value]) => value !== undefined,
  );
  const edited = editCube(text, cube.name, {
    own: { title, description, ...lookups?.own },
    meta: { icon, date, sources, ...lookups?.meta },
  });
  const reading = await planReading(context, { model, home, text: edited }, change);
  const dated = await datedOf(context, change, {
    model,
    file,
    cube: cube.name,
    date,
    text: reading === undefined ? edited : reading.text,
  });
  const read = readingOf(home, date, reading);
  return {
    file,
    text: dated.text,
    details: {
      name: cube.name,
      file,
      ...Object.fromEntries(said),
      ...(lookups === undefined ? {} : { lookups: lookups.lookups }),
      ...calendarSaid(dated, date),
    },
    ...read,
    check: dated.joined ? acrossCalendar(read.check) : read.check,
    lookups,
    beside: dated.beside,
  };
}

/** The cube's file as changed, with its date or none. */
interface Changed {
  readonly model: readonly Located[];
  readonly file: string;
  readonly cube: string;
  readonly date: string | undefined;
  readonly text: string;
}

/**
 * The changed file with the cube's calendar join following its date, when the change gives a
 * date: restating the date a cube has writes a join it lacks. Any other change leaves the join.
 */
async function datedOf(context: Context, change: CubeChange, changed: Changed): Promise<Dated> {
  const { model, file, date, text } = changed;
  if (change.date === undefined) {
    return { text, beside: [], joined: false };
  }
  const { cube } = findCube(cubesIn(file, text), changed.cube);
  const dated = await datedCube(context, { text, cube, date, model });
  // Without a replacement join, datedCube changes the text only to drop an existing join.
  if (!dated.joined && dated.text !== text) {
    await refuseUsedJoin(context, model, cube.name, CALENDAR);
  }
  return dated;
}

/** What the result says of the calendar, for a change that gave a date. */
function calendarSaid(dated: Dated, date: string | undefined): Pick<CubeDetails, "calendar"> {
  if (dated.joined && date !== undefined) {
    const guessed = dated.guessed === undefined ? "" : ` ${dated.guessed}`;
    return { calendar: `Joined to the ${CALENDAR} cube on ${date}.${guessed}` };
  }
  return dated.reason === undefined ? {} : { calendar: dated.reason };
}

/** The check with a field of the calendar, so Cube runs the cube's join to it. */
function acrossCalendar(check: CubeQuery | undefined): CubeQuery | undefined {
  return check && { ...check, dimensions: [...(check.dimensions ?? []), `${CALENDAR}.is_weekend`] };
}

/** What Cube runs of the changed cube, and its table: every member where what it reads changes. */
function readingOf(
  { cube, file }: Located,
  date: string | undefined,
  reading: ReadingChange | undefined,
): Pick<Planned, "check" | "table" | "reading"> {
  return reading === undefined
    ? { check: checkOf(cube, date), table: tablesOf(cube)[0], reading }
    : {
        check: everyMember(findCube(cubesIn(file, reading.text), cube.name).cube),
        table: reading.table ?? tablesOf(cube)[0],
        reading,
      };
}

/**
 * Changes the cube's title, description, icon, date, and sources as asked, and commits the change as
 * the person. Cube runs the cube as changed first, so a model it can't read is never written.
 */
export async function changeCube(context: Context, change: CubeChange): Promise<CubeDetails> {
  const { cube: _cube, ...given } = change;
  if (Object.keys(given).length === 0) {
    throw new CommandError(
      "invalid_input",
      "There is nothing to change: give a title, a description, an icon, a date, sources, lookups, a mart, a table, or a primary_key.",
    );
  }
  return writeChecked(context, {
    done: "changed",
    plan: async () => planChange(context, change),
    first: async ({ lookups, reading }) => {
      const [repeated] = await lookupRepeats(context, lookups?.counts ?? []);
      if (repeated !== undefined) {
        throw new CommandError("conflict", repeated);
      }
      const count = reading?.keyCount;
      if (count !== undefined) {
        const { rows, keys } = await countKey(context, count);
        if (rows !== keys) {
          throw new CommandError(
            "conflict",
            `${count.columns.join(" and ")} isn't different on every row, or is empty on some: its ${String(rows)} rows hold ${String(keys)} values. Nothing was changed. Pick another key with primary_key.`,
          );
        }
      }
    },
    check: ({ check: query }) => query && { what: change.cube, query },
    commit: async ({ details, table, beside }) => {
      const coverage = await withCoverageCube(context, { sources: details.sources, table });
      const added = `${coverage.length === 0 ? "" : ADDED_COVERAGE}${beside.length === 0 ? "" : ADDED_CALENDAR}`;
      return {
        also: [...coverage, ...beside],
        message: `Change cube "${details.title ?? details.name}"${added}`,
        result: details,
      };
    },
  });
}
