// The ops a hand edit of a notebook's step sends (concept/notebooks.md#editing-by-hand), the same
// ones the agent sends.
import {
  isDerived,
  isPython,
  type App,
  type PlainOp,
  type Component,
  type Dataset,
  type DatasetResult,
} from "@dipper/core/browser";
import { isAdded, rowBefore, type Step } from "./steps.ts";

type DataStep = Extract<Step, { kind: "data" }>;
type Datasets = NonNullable<App["datasets"]>;

const newId = (type: Component["type"]): string =>
  `${type}_${crypto.randomUUID().replaceAll("-", "")}`;

/** Where a new step goes: before the one at this place, or last. */
export interface Spot {
  readonly steps: readonly Step[];
  readonly index: number;
}

/** The first dataset from the spot on, which the new step is declared above. */
const nextDataset = ({ steps, index }: Spot): string | undefined =>
  steps.slice(index).find((step) => step.kind === "data")?.name;

/** The steps a step declared above `next` can read. */
export function namesAbove(datasets: Datasets, next: string | undefined): string[] {
  const names = Object.keys(datasets);
  return next === undefined ? names : names.slice(0, names.indexOf(next));
}

export const STARTERS = ["warehouse", "derived", "python"] as const;
export type Starter = (typeof STARTERS)[number];

/** A step that already runs, for its author to change. One over warehouse tables lists them. */
function starterOf(kind: Starter, above: string): Dataset {
  if (kind === "warehouse") {
    return {
      source: "warehouse",
      sql: "select table_catalog, table_schema, table_name\nfrom information_schema.tables\norder by 1, 2, 3",
    };
  }
  if (kind === "derived") {
    return { source: "derived", sql: `select *\nfrom ${above}` };
  }
  return {
    source: "python",
    tables: { [above]: above },
    code: `import pandas as pd\n\n\ndef run(${above}: pd.DataFrame) -> pd.DataFrame:\n    return ${above}\n`,
  };
}

/** The step a new one at this spot reads until its author says otherwise: the one just above. */
export function readsAt(spot: Spot, datasets: Datasets): string | undefined {
  const usable = new Set(namesAbove(datasets, nextDataset(spot)));
  return spot.steps
    .slice(0, spot.index)
    .findLast((step): step is DataStep => step.kind === "data" && usable.has(step.name))?.name;
}

/** Adds a step and the table that shows it. */
export function addStep(name: string, kind: Starter, spot: Spot, datasets: Datasets): PlainOp[] {
  const before = nextDataset(spot);
  return [
    {
      op: "dataset.add",
      name,
      dataset: starterOf(kind, readsAt(spot, datasets) ?? ""),
      ...(before === undefined ? {} : { before }),
    },
    {
      op: "component.add",
      component: { id: newId("table"), type: "table", dataset: name },
      at: { x: 0, y: rowBefore(spot.steps, spot.index), w: 12 },
    },
  ];
}

/**
 * Puts the table the page adds for the step at this spot in the file, so that text can go above it.
 * Undefined where something already shows the step.
 */
export function showNext({ steps, index }: Spot): PlainOp | undefined {
  const next = steps[index];
  return next?.kind === "data" && next.components.every(isAdded)
    ? {
        op: "component.add",
        component: { id: newId("table"), type: "table", dataset: next.name },
        at: { x: 0, y: rowBefore(steps, index), w: 12 },
      }
    : undefined;
}

export function addText({ steps, index }: Spot): Extract<PlainOp, { op: "component.add" }> {
  return {
    op: "component.add",
    component: { id: newId("markdown"), type: "markdown", text: "" },
    at: { x: 0, y: rowBefore(steps, index), w: 12, h: 8 },
  };
}

/** Removes the step and everything that shows it. */
export const removeStep = ({ name, components }: DataStep): PlainOp[] => [
  ...components
    .filter((component) => !isAdded(component))
    .map(({ id }): PlainOp => ({ op: "component.remove", id })),
  { op: "dataset.remove", name },
];

/** Changes what the step runs. */
export const setCode = (name: string, dataset: Dataset, text: string): PlainOp => ({
  op: "dataset.update",
  name,
  set: dataset.source === "python" ? { code: text } : { sql: text },
});

/** Shows a column to the people the notebook is shared with, or hides it from them again. */
export function toggleShared(name: string, dataset: Dataset, column: string): PlainOp | undefined {
  if (!isDerived(dataset)) {
    return undefined;
  }
  const { shared = [] } = dataset;
  const kept = shared.filter((each) => each !== column);
  return {
    op: "dataset.update",
    name,
    set: { shared: kept.length < shared.length ? kept : [...shared, column] },
  };
}

/** Whether the step's code is its own to change. A saved function's isn't, and metrics have none. */
export const hasCode = (dataset: Dataset): boolean =>
  isDerived(dataset) && dataset.source !== "function";

/**
 * Gives Python a step's rows, under the step's name, or takes them away. Undefined when it would be
 * left with none, since Python needs something to read.
 */
export function toggleRead(name: string, dataset: Dataset, step: string): PlainOp | undefined {
  if (!isDerived(dataset) || !isPython(dataset)) {
    return undefined;
  }
  const kept = Object.entries(dataset.tables).filter(([, source]) => source !== step);
  const tables =
    kept.length < Object.keys(dataset.tables).length ? kept : [...kept, [step, step] as const];
  return tables.length === 0
    ? undefined
    : { op: "dataset.update", name, set: { tables: Object.fromEntries(tables) } };
}

export const SHAPES = ["table", "bar", "line", "kpi"] as const;
export type Shape = (typeof SHAPES)[number];

/** The most measures a chart starts with. The rest stay in the table. */
const MOST_LINES = 4;

/**
 * The step's rows drawn another way, from what its columns hold: numbers go up the side, and the
 * first time, or else the first other column, along the bottom. Undefined where they don't fit.
 */
export function drawnAs(
  shape: Shape,
  dataset: string,
  columns: DatasetResult["columns"],
): Component | undefined {
  const base = { id: newId(shape), dataset };
  if (shape === "table") {
    return { ...base, type: "table" };
  }
  const numbers = columns.filter(({ type }) => type === "number").map(({ name }) => name);
  const [number] = numbers;
  if (shape === "kpi") {
    return number === undefined ? undefined : { ...base, type: "kpi", field: number };
  }
  const x = (
    columns.find(({ type }) => type === "time") ??
    columns.find(({ type }) => type !== "number") ??
    columns[0]
  )?.name;
  const y = numbers.filter((name) => name !== x).slice(0, MOST_LINES);
  return x === undefined || y.length === 0 ? undefined : { ...base, type: shape, x, y };
}

/** Swaps the one component that shows the step for another, in its place. */
export function showAs(next: Component, steps: readonly Step[], step: DataStep): PlainOp[] {
  const [shown] = step.components;
  const removed: PlainOp[] =
    shown === undefined || isAdded(shown) ? [] : [{ op: "component.remove", id: shown.id }];
  return [
    ...removed,
    {
      op: "component.add",
      component: next,
      at: { x: 0, y: rowBefore(steps, steps.indexOf(step)), w: next.type === "kpi" ? 4 : 12 },
    },
  ];
}
