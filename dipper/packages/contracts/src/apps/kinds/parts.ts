// What every kind of component is made of (concept/apps.md#components): the fields they share, and
// what each kind's file says about itself. A kind's file holds everything core knows about it: its
// schema, its sizes, and how it reads its dataset. index.ts puts the kinds together.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import type { Column } from "../../cube/schema.ts";
import { NumberFormat } from "../format.ts";
import { COLUMNS, MAX_HEIGHT } from "../placement.ts";

/** What a name looks like, for a check that words its own sentence about one. */
export const NAME = /^[a-z][a-z0-9_]*$/;
export const NAME_LENGTH = 64;

/** Names datasets, inputs, and components, such as revenue_weekly. */
export const Name = Type.String({ pattern: NAME.source, maxLength: NAME_LENGTH });

/**
 * A component's id where Dipper names one: its own, or on a deck its slide's and its own, such as
 * exec-summary.revenue, since two slides may use the same element id.
 */
export const ComponentId = Type.String({
  pattern: `${NAME.source}|^[a-z][a-z0-9_-]*[.][a-z][a-z0-9_-]*$`,
  maxLength: 100,
});

const Height = Type.Integer({ minimum: 1, maximum: MAX_HEIGHT, description: "In 20-pixel rows." });

/** Where a component sits on the grid, and how large it is (concept/apps.md#layout). */
export const At = Type.Object(
  {
    x: Type.Integer({
      minimum: 0,
      maximum: COLUMNS - 1,
      description: "The column, from 0 at the left.",
    }),
    y: Type.Integer({ minimum: 0, maximum: 100_000, description: "The row, from 0 at the top." }),
    w: Type.Integer({
      minimum: 1,
      maximum: COLUMNS,
      description: `Width in columns, out of ${String(COLUMNS)}.`,
    }),
    h: Height,
  },
  strict,
);

/**
 * A column of the component's dataset: a member, or a column a derived dataset's SQL names, such
 * as share. bindings.ts checks that a Cube dataset has it.
 */
export const Field = Type.String({
  pattern: "^[A-Za-z_][A-Za-z0-9_]*([.][A-Za-z_][A-Za-z0-9_]*){0,2}$",
  description: "A member, such as orders.net_revenue, or a derived dataset's column.",
});

/** Number formats a component sets in place of the model's (concept/apps.md#number-formats). */
export const format = Type.Optional({
  ...NumberFormat,
  description:
    "How the component writes every number it shows, in place of each column's format from the model: a KPI's value and previous value, a chart's value axis and hover values, and a table's number columns. A chart's x keeps its own format unless formats names it. Currency is written in whole dollars from $100 up and with cents below, such as $41,280 and $12.50: cents everywhere is { decimals: 2 }, whole dollars everywhere { decimals: 0 }, and $1.2M { compact: true, decimals: 1 }. Plain numbers from 1,000 use whole units unless you set decimals. Simple SQL aliases and operations like ROUND and SUM on one table inherit the source format. Check the units of other calculations and set their formats where needed. A format changes how a number is written, never the number: sorting, changes, and downloads use the full value. Round in the dataset's SQL only when the value itself should change. Set it with component.update, and take it off by setting it to null.",
});
export const formats = Type.Optional(
  Type.Record(Field, NumberFormat, {
    description:
      'Formats for single fields the component shows, by field name, each over the component\'s format, such as { "orders.count": { compact: true } }.',
  }),
);

/** The longest title a component takes. */
export const LONGEST_TITLE = 120;

/** A title a person types: on one line, with no space at either end. */
export const Title = Type.String({
  pattern: "^\\S([^\\n\\r]*\\S)?$",
  maxLength: LONGEST_TITLE,
});

/** Names a chart sets for its measures in place of the model's (concept/apps.md#components). */
export const labels = Type.Optional(
  Type.Record(Field, Title, {
    description:
      "Names for single measures the chart draws, by field name, shown in its legend and tooltip in place of the field's own.",
  }),
);

/** The theme's series colors, as a chart names them: palette slots 1 to 8 (concept/themes.md). */
export const SERIES_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** A series by name: a measure's field, or a value of the dimension that splits the chart. */
const SeriesName = Type.String({ minLength: 1, maxLength: 200 });

/** The most series a chart sets something for: as many as it draws (concept/themes.md). */
const MOST_SERIES = 32;

/** Series colors a chart sets in place of the theme's order (concept/apps.md#series-styles). */
export const colors = Type.Optional(
  Type.Record(SeriesName, Type.Integer({ minimum: 1, maximum: SERIES_SLOTS.length }), {
    maxProperties: MOST_SERIES,
    description:
      "Colors for single series, by name, each a slot of the theme's palette from 1 to 8, never a color value. A series is named by its measure's field, or on a chart a dimension splits by that dimension's value, such as Email. Other series take the slots left.",
  }),
);

/** How a line is drawn when not solid. */
const Stroke = Type.Union([Type.Literal("dashed"), Type.Literal("dotted")]);
export type Stroke = Static<typeof Stroke>;

/** Lines a chart draws dashed or dotted (concept/apps.md#series-styles). */
export const strokes = Type.Optional(
  Type.Record(SeriesName, Stroke, {
    maxProperties: MOST_SERIES,
    description:
      "Lines drawn dashed or dotted, by series name as in colors, such as a forecast or a target beside the actual. A line left out is solid. Only for series drawn as lines.",
  }),
);

/** The theme's colors a component can name (concept/themes.md). */
export const THEME_COLORS = ["good", "bad", "warning", "neutral", "accent"] as const;
export type ThemeColor = (typeof THEME_COLORS)[number];

/** The fields every kind of component has. */
export const common = {
  id: Name,
  /** Set on a component in the layout. One that fills the page has none. */
  at: Type.Optional(At),
  title: Type.Optional(Type.String()),
  requires: Type.Optional(
    Type.Array(Type.String(), { description: "Roles the client needs, or the component hides." }),
  ),
};

/** The title of a component in a chat answer (answer.ts), which has no id, dataset, or place. */
export const answerTitle = Type.Optional(
  Type.String({ description: "Left out, the component is titled by what it shows." }),
);

/** The component's title for its answer, when it has one. */
export const titled = (component: { readonly title?: string | undefined }): { title?: string } =>
  component.title === undefined ? {} : { title: component.title };

/** A width in columns and a height in rows. */
export interface Size {
  readonly w: number;
  readonly h: number;
}

/** What a kind says about each `type` it draws. */
export interface KindFacts {
  /**
   * The smallest size it can be drawn at. Below it a KPI's number runs into its label and a
   * table's columns run into the next component.
   */
  readonly smallest: Size;
  /** The size a new one gets when none is given. Left out, the full width at a chart's height. */
  readonly usual?: Size;
}

/** A kind that draws a dataset's rows also says when to pick it, as the agent's rules put it. */
export interface DataKindFacts extends KindFacts {
  readonly hint: string;
}

/** The parts of a Cube dataset a component is checked against. */
export interface Grouped {
  /** The members its rows are grouped by. */
  readonly grouping: readonly string[];
  readonly measures: readonly string[];
  /** The members its filters test. */
  readonly filtered: readonly string[];
  /** The time dimension its rows are bucketed by, when they are. */
  readonly time?: string | undefined;
}

/** How one component reads its dataset, as its kind works it out. */
export interface Bound<Answer> {
  /** The dataset columns it names. A table that names none shows them all. */
  readonly fields: string[];
  /**
   * What it sets for single fields it doesn't show, such as a format or a label, so a typo isn't
   * silent.
   */
  readonly fieldProblems: string[];
  /** What is wrong with how it reads a Cube dataset that has every field it names. */
  readonly datasetProblems: (dataset: Grouped) => string[];
  /** What is wrong with how it reads a derived dataset, whose columns only a run knows. */
  readonly derivedProblems: string[];
  /** The columns it shows, of those its dataset returned. */
  readonly shown: (columns: readonly Column[]) => string[];
  /** Why it can't draw the columns its dataset returned, which only their types say. */
  readonly unreadable?: (columns: readonly Column[]) => string[];
  /** The component as an answer has it: what it draws, without its place in an app. */
  readonly answer: Answer;
}

/**
 * Whether the column is the one a component names: the field itself, or a time dimension under the
 * bucket its dataset gives it, such as orders.ordered_at.day for orders.ordered_at.
 */
export function matchesColumn(column: Column, name: string): boolean {
  return column.name === name || column.name.startsWith(`${name}.`);
}

/** The column a component names: the one with that exact name, or else a time dimension under its bucket. */
export function namedColumn(columns: readonly Column[], name: string): Column | undefined {
  return (
    columns.find((column) => column.name === name) ??
    columns.find((column) => matchesColumn(column, name))
  );
}

/** The name of the column a grouping dimension came back as, or the dimension's own when none did. */
export const columnOf = (columns: readonly Column[], name: string): string =>
  namedColumn(columns, name)?.name ?? name;

/** The columns a chart over x buckets shows: its x and its measures, after its groups when it names no x. */
export function chartShown(
  x: string | undefined,
  measures: readonly string[],
): (columns: readonly Column[]) => string[] {
  return (columns) => {
    if (x !== undefined) {
      return [columnOf(columns, x), ...measures];
    }
    const groups = columns.filter(
      (column) => column.type !== "number" && !measures.includes(column.name),
    );
    return [...groups.map(({ name }) => name), ...measures];
  };
}

interface Formatted {
  readonly id: string;
  readonly formats?: Readonly<Record<string, unknown>> | undefined;
}

interface Named extends Formatted {
  readonly labels?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * The fields a component sets something for that it doesn't show, each as a sentence such as
 * "t totals share, which it doesn't show". One that names no fields shows all.
 */
export function unshownProblems(
  id: string,
  sets: string,
  fields: Iterable<string>,
  shown: readonly string[] | undefined,
): string[] {
  if (shown === undefined) {
    return [];
  }
  return [...fields]
    .filter((field) => !shown.includes(field))
    .map(
      (field) => `${id} ${sets} ${field}, which it doesn't show. It shows: ${shown.join(", ")}.`,
    );
}

/** The formats a component sets for fields it doesn't show. One that names no fields shows all. */
export const fieldFormatProblems = (
  component: Formatted,
  shown: readonly string[] | undefined,
): string[] =>
  unshownProblems(component.id, "sets a format for", Object.keys(component.formats ?? {}), shown);

/** The formats and then the labels a component sets for fields it doesn't show. */
export const fieldNamingProblems = (
  component: Named,
  shown: readonly string[] | undefined,
): string[] => [
  ...fieldFormatProblems(component, shown),
  ...unshownProblems(component.id, "sets a label for", Object.keys(component.labels ?? {}), shown),
];
