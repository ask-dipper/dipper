// How a table draws single columns' cells: a bar or a heatmap behind a number
// (concept/apps.md#bars-and-heatmaps), or an address as a picture or a link
// (concept/apps.md#images-and-links), and a column's width and wrapping
// (concept/apps.md#column-widths-and-wrapping). What `cells` holds, and what is wrong with it. Browser code
// reads this too.
import Type, { type Static } from "typebox";
import { level, type Level, type SwapLevel } from "./number-from.ts";
import { Field, Name, unshownProblems } from "./parts.ts";
import { crossedEnds } from "./y-axis.ts";

/** The narrowest and widest a column's own width can be, in pixels. */
export const COLUMN_WIDTH = { min: 48, max: 960 } as const;

/** The padding a cell keeps on each side of its value, which the column's width includes. */
const CELL_PADDING = 8;
/** The sort arrow's room beside a heading, and the gap between them, sorted or not. */
const ARROW_ROOM = 16;

/** The room a column's value has inside its cell's padding. */
export const valueRoom = (width: number): number => width - 2 * CELL_PADDING;
/** The room a column's heading has beside its sort arrow. The page cuts a longer one. */
export const headingRoom = (width: number): number => Math.max(0, valueRoom(width) - ARROW_ROOM);

const CellDisplay = Type.Object(
  {
    show: Type.Optional(
      Type.Enum(["bar", "image", "link"], {
        description:
          "bar draws a bar behind the number, from zero, as long as the value is large. image draws the cell's https address as a small picture, such as a product's photo, which opens larger in a popup when clicked. link makes the cell's text a link to the address in href, or to its own value. An address has to be a column of the dataset: never write one yourself. A PDF or PNG leaves pictures blank.",
      }),
    ),
    heat: Type.Optional(
      Type.Enum(["sequential", "diverging"], {
        description:
          "Shades the cell by its value. sequential: stronger the larger it is, from the column's smallest to its largest. diverging: away from center, in the good color on the better side and the bad color on the other.",
      }),
    ),
    center: Type.Optional(level("Where a diverging heat has no shade. 0 when left out.")),
    min: Type.Optional(level("The scale's low end, in place of the column's smallest value.")),
    max: Type.Optional(
      level("The scale's high end, in place of the column's largest value, such as 1."),
    ),
    href: Type.Optional({
      ...Field,
      description:
        "With show: link, the dataset column that holds the address. With show: image, the one that holds a larger version of the picture for its popup, about 1,000 pixels wide; left out, the popup shows the cell's own. The table needn't show the column.",
    }),
    scale: Type.Optional({
      ...Name,
      description:
        "A name columns share to use one scale across them, such as the weeks of a cohort table.",
    }),
    width: Type.Optional(
      Type.Integer({
        minimum: COLUMN_WIDTH.min,
        maximum: COLUMN_WIDTH.max,
        description:
          "The column's width in pixels, in place of the width its widest value gives it. Longer text wraps there, or is cut with wrap: false. Leave width and wrap out unless the person asks or a column is far too wide or narrow.",
      }),
    ),
    wrap: Type.Optional(
      Type.Boolean({
        description:
          "Text wraps onto more lines at the column's width or 48 characters, and rows grow to fit, unless this is false, which keeps it to one line and cuts it with an ellipsis, for a compact table. Numbers and dates never wrap.",
      }),
    ),
  },
  { additionalProperties: false, minProperties: 1 },
);
type CellDisplay = Static<typeof CellDisplay>;

export const Cells = Type.Record(Field, CellDisplay, {
  examples: [{ "sales.net_revenue": { show: "bar" } }],
  description:
    "How single columns draw their cells, by field name, such as { \"sales.net_revenue\": { show: bar } }: a bar or a heatmap behind the number, an address as a picture or a link, the column's width, or whether its text wraps. Each field must be one the table shows. The check doesn't show colors.",
});
export type Cells = Static<typeof Cells>;

/** A column's display with its scale as numbers, or as whatever stands in for a level. */
type CellDisplayAt<N> = Omit<CellDisplay, "min" | "max" | "center"> & {
  readonly min?: N;
  readonly max?: N;
  readonly center?: N;
};
export type CellsAt<N> = Readonly<Record<string, CellDisplayAt<N>>>;

/** The cells with each part of a scale swapped, without the parts that have none. */
export function swapCells<N>(cells: CellsAt<Level>, swap: SwapLevel<N>): CellsAt<N> {
  return Object.fromEntries(
    Object.entries(cells).map(([field, { min, max, center, ...rest }]) => {
      const at = (key: string, held: Level | undefined): N | undefined =>
        held === undefined ? undefined : swap(held, `${field}'s ${key}`, ["cells", field, key]);
      const [low, high, middle] = [at("min", min), at("max", max), at("center", center)];
      return [
        field,
        {
          ...rest,
          ...(low === undefined ? {} : { min: low }),
          ...(high === undefined ? {} : { max: high }),
          ...(middle === undefined ? {} : { center: middle }),
        },
      ];
    }),
  );
}

interface Table {
  readonly id: string;
  readonly columns?: readonly string[] | undefined;
  readonly cells?: Cells | undefined;
}

/** Whether the display sets part of a scale, which needs a bar or a heat to draw on it. */
const setsScale = ({ min, max, scale }: CellDisplay): boolean =>
  min !== undefined || max !== undefined || scale !== undefined;

/** What a display sets that needs another part of it to mean anything. */
function strayProblems(display: CellDisplay): string[] {
  const { show, heat } = display;
  const problems: string[] = [];
  if (display.href !== undefined && show !== "link" && show !== "image") {
    problems.push("sets an href, which only show: link and show: image have");
  }
  if (display.center !== undefined && heat !== "diverging") {
    problems.push("sets a center, which only heat: diverging has");
  }
  if (show === undefined && heat === undefined && setsScale(display)) {
    problems.push("sets a scale with nothing to draw on it: add show: bar or heat");
  }
  return problems;
}

/** What is wrong with one column's display, as the end of a sentence about it. */
function displayProblems(display: CellDisplay): string[] {
  const crossed = crossedEnds(display.min, display.max);
  return [...strayProblems(display), ...(crossed === undefined ? [] : [crossed])];
}

/** The dataset columns the cells read besides their own: each link's address, and each picture's larger version. */
export function cellsFields(cells: Cells | undefined): string[] {
  return Object.values(cells ?? {}).flatMap((display) => display.href ?? []);
}

/** What is wrong with a table's `cells`, apart from what only its dataset's rows can say. */
export function cellsProblems(table: Table): string[] {
  const { columns } = table;
  return Object.entries(table.cells ?? {}).flatMap(([field, display]) => [
    ...unshownProblems(table.id, "sets cells for", [field], columns),
    ...displayProblems(display).map((problem) => `${table.id}'s cells for ${field} ${problem}.`),
  ]);
}
