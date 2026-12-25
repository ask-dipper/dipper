// The numbers a chart or a table is read against that come from data (concept/apps.md
// #numbers-from-data): which cells a component names, and its settings with each cell's number in
// its place, so the page and app.check draw the same lines, scales, and highlights.
import { combo } from "./kinds/combo.ts";
import { swapCells, type CellsAt } from "./kinds/cells.ts";
import { swapHighlight, type RuleAt } from "./kinds/highlight.ts";
import type { Component } from "./kinds/index.ts";
import { comparedValue } from "./kinds/kpi.ts";
import type { Level, LevelPath, SwapLevel } from "./kinds/number-from.ts";
import { swapLines, type LineAt } from "./kinds/reference-lines.ts";
import { scatter } from "./kinds/scatter.ts";
import { series } from "./kinds/series.ts";
import { table } from "./kinds/table.ts";
import { swapAxis, type AxisAt } from "./kinds/y-axis.ts";
import { readsDataset } from "./reads.ts";

/** The settings a component's levels are in, under their own names. */
interface LevelsAt<N> {
  readonly reference_lines?: LineAt<N>[];
  readonly y_axis?: AxisAt<N>;
  readonly right_axis?: AxisAt<N>;
  readonly cells?: CellsAt<N>;
  readonly highlight?: RuleAt<N>[];
}

type ScatterLines<N> = Partial<Readonly<Record<"x" | "y", LineAt<N>[]>>>;

function swapScatter<N>(component: Component, swap: SwapLevel<N>): ScatterLines<N> | undefined {
  if (!scatter.is(component) || component.reference_lines === undefined) {
    return undefined;
  }
  const { x, y } = component.reference_lines;
  return {
    ...(x === undefined ? {} : { x: swapLines(x, swap, ["reference_lines", "x"]) }),
    ...(y === undefined ? {} : { y: swapLines(y, swap, ["reference_lines", "y"]) }),
  };
}

function swapAxes<N>(component: Component, swap: SwapLevel<N>): LevelsAt<N> {
  if (!series.is(component) && !combo.is(component)) {
    return {};
  }
  const { y_axis: left, right_axis: right } = component;
  return {
    ...(left === undefined ? {} : { y_axis: swapAxis(left, swap, "y_axis") }),
    ...(right === undefined ? {} : { right_axis: swapAxis(right, swap, "right_axis") }),
  };
}

function swapLevels<N>(component: Component, swap: SwapLevel<N>): LevelsAt<N> {
  if (table.is(component)) {
    const { cells, highlight } = component;
    return {
      ...(cells === undefined ? {} : { cells: swapCells(cells, swap) }),
      ...(highlight === undefined ? {} : { highlight: swapHighlight(highlight, swap) }),
    };
  }
  return {
    ...swapAxes(component, swap),
    ...(series.is(component) && component.reference_lines !== undefined
      ? { reference_lines: swapLines(component.reference_lines, swap, ["reference_lines"]) }
      : {}),
  };
}

/** A cell a component reads a number from. */
export interface LevelCell {
  readonly dataset: string;
  readonly field: string;
  /** From 0. */
  readonly row: number;
  /** What the number is for, such as "the line Target". */
  readonly what: string;
  /** Where the component's file names the dataset, or undefined for its own, which it leaves out. */
  readonly path: LevelPath | undefined;
}

/** The cell a level names, or undefined for a typed number. */
function cellOf(
  component: Component,
  level: Level,
  what: string,
  path: LevelPath,
): LevelCell | undefined {
  if (typeof level === "number" || !readsDataset(component)) {
    return undefined;
  }
  const { dataset, field, row = 1 } = level;
  return {
    dataset: dataset ?? component.dataset,
    field,
    row: row - 1,
    what,
    path: dataset === undefined ? undefined : [...path, "dataset"],
  };
}

/** Every cell the component's lines, axes, cells and highlights read a number from. */
export function levelCells(component: Component): LevelCell[] {
  const cells: LevelCell[] = [];
  const collect: SwapLevel<never> = (level, what, path) => {
    const cell = cellOf(component, level, what, path);
    if (cell !== undefined) {
      cells.push(cell);
    }
    return undefined;
  };
  swapLevels(component, collect);
  swapScatter(component, collect);
  return cells;
}

/** The component with each dataset its levels name renamed. */
export function renameLevels(component: Component, rename: (name: string) => string): Component {
  const swap: SwapLevel<Level> = (level) =>
    typeof level === "number" || level.dataset === undefined
      ? level
      : { ...level, dataset: rename(level.dataset) };
  if (scatter.is(component)) {
    const lines = swapScatter(component, swap);
    return lines === undefined ? component : { ...component, reference_lines: lines };
  }
  if (table.is(component)) {
    const { cells, highlight } = swapLevels(component, swap);
    return { ...component, ...(cells && { cells }), ...(highlight && { highlight }) };
  }
  if (combo.is(component)) {
    return { ...component, ...swapAxes(component, swap) };
  }
  return series.is(component) ? { ...component, ...swapLevels(component, swap) } : component;
}

/** The rows of a dataset as they stand: read, still on their way, or why there are none. */
export type LevelRows =
  { readonly rows: Parameters<typeof comparedValue>[1] } | { readonly problem: string } | undefined;

/** A component's settings with a number in place of each cell, and without what has none. */
export interface Settled extends LevelsAt<number> {
  /** A scatter plot's lines, by axis. */
  readonly axisLines?: ScatterLines<number> | undefined;
  /** What isn't drawn for want of a number, each as a sentence. */
  readonly gaps: readonly string[];
  /** Whether a dataset it reads a number from is still on its way. */
  readonly waiting: boolean;
}

const sentence = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/** What the component is drawn with, from the rows of each dataset its levels name. */
export function settledLevels(
  component: Component,
  rowsOf: (dataset: string) => LevelRows,
): Settled {
  const gaps: string[] = [];
  let waiting = false;
  const swap: SwapLevel<number> = (level, what, path) => {
    if (typeof level === "number") {
      return level;
    }
    const cell = cellOf(component, level, what, path);
    const loaded = cell && rowsOf(cell.dataset);
    if (cell === undefined || loaded === undefined) {
      waiting = true;
      return undefined;
    }
    if ("problem" in loaded) {
      gaps.push(`${sentence(what)} has no value: ${loaded.problem}`);
      return undefined;
    }
    const value = comparedValue(cell, loaded.rows);
    if (value === null) {
      const where = cell.row === 0 ? "" : ` in row ${String(cell.row + 1)}`;
      gaps.push(
        `${sentence(what)} has no value: dataset ${cell.dataset} has no number for ${cell.field}${where}.`,
      );
    }
    return value ?? undefined;
  };
  const levels = swapLevels(component, swap);
  const axisLines = swapScatter(component, swap);
  return { ...levels, axisLines, gaps, waiting };
}
