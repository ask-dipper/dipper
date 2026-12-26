// An analysis's steps, as its page lists them (concept/analyses.md#steps): its text and datasets in
// the order it lays its components out, each dataset with the components that show it, after the
// datasets it reads.
import {
  datasetsRead,
  isDerived,
  isPython,
  readsDataset,
  type App,
  type Component,
  type Dataset,
} from "@dipper/core/browser";

/** Text on its own, or a dataset with what shows its rows. */
export type Step =
  | { readonly kind: "text"; readonly component: Component }
  | {
      readonly kind: "data";
      readonly name: string;
      readonly dataset: Dataset;
      readonly components: readonly Component[];
    };

/** No component's id has a space, so a table the page adds never takes one's place. */
const tableOf = (name: string): Component => ({
  id: `${name} rows`,
  type: "table",
  dataset: name,
  at: { x: 0, y: 0, w: 12, h: 16 },
});

const placeOf = ({ at }: Component): readonly [number, number] => [at?.y ?? 0, at?.x ?? 0];

function inReadingOrder(layout: App["layout"]): Component[] {
  return (Array.isArray(layout) ? layout : [layout.fill]).toSorted((a, b) => {
    const [[aRow, aColumn], [bRow, bColumn]] = [placeOf(a), placeOf(b)];
    return aRow - bRow || aColumn - bColumn;
  });
}

/** Puts each dataset nothing shows or reads after the one declared before it, or first of them all. */
function withUnshown(
  order: readonly (Component | string)[],
  names: readonly string[],
): (Component | string)[] {
  const whole = [...order];
  for (const [index, name] of names.entries()) {
    if (!whole.includes(name)) {
      const above = names[index - 1];
      const first = whole.findIndex((each) => typeof each === "string");
      const place = above === undefined ? first : whole.indexOf(above) + 1;
      whole.splice(place === -1 ? whole.length : place, 0, name);
    }
  }
  return whole;
}

export function stepsOf(app: App): Step[] {
  const datasets = app.datasets ?? {};
  const shown = new Map<string, Component[]>();
  const order: (Component | string)[] = [];
  const add = (name: string): Component[] => {
    const components = shown.get(name) ?? [];
    if (!shown.has(name)) {
      shown.set(name, components);
      order.push(name);
    }
    return components;
  };
  for (const component of inReadingOrder(app.layout)) {
    if (readsDataset(component)) {
      datasetsRead(datasets, component.dataset).forEach(add);
      add(component.dataset).push(component);
    } else {
      order.push(component);
    }
  }
  return withUnshown(order, Object.keys(datasets)).flatMap((each): Step[] => {
    if (typeof each !== "string") {
      return [{ kind: "text", component: each }];
    }
    const dataset = datasets[each];
    const components = shown.get(each) ?? [];
    return dataset === undefined
      ? []
      : [
          {
            kind: "data",
            name: each,
            dataset,
            components: components.length === 0 ? [tableOf(each)] : components,
          },
        ];
  });
}

const partsOf = (step: Step): readonly Component[] =>
  step.kind === "text" ? [step.component] : step.components;

/** Whether the page added the component to show a step nothing else shows. */
export const isAdded = ({ id }: Component): boolean => id.includes(" ");

/** The row under everything in the layout. */
const bottomOf = (components: readonly Component[]): number =>
  Math.max(0, ...components.map(({ at }) => (at === undefined ? 0 : at.y + at.h)));

/** The row a new component takes to come before the steps from this one on. */
export function rowBefore(steps: readonly Step[], index: number): number {
  const next = steps.slice(index).flatMap(partsOf)[0];
  return next === undefined ? bottomOf(steps.flatMap(partsOf)) : placeOf(next)[0];
}

/**
 * The analysis with a table for each step nothing shows, so the page reads every step's rows. Each
 * takes the row of what comes after it, so the steps keep their order.
 */
export function withEveryStep(app: App): App {
  const steps = stepsOf(app);
  const { layout } = app;
  const bottom = bottomOf(Array.isArray(layout) ? layout : []);
  const rowAfter = (index: number): number => {
    const next = steps
      .slice(index)
      .flatMap(partsOf)
      .find((part) => !isAdded(part));
    return next === undefined ? bottom : placeOf(next)[0];
  };
  return {
    ...app,
    layout: steps.flatMap((step, index) =>
      partsOf(step).map((part) =>
        isAdded(part) ? { ...part, at: { x: 0, w: 12, h: 16, y: rowAfter(index) } } : part,
      ),
    ),
  };
}

const KINDS: Readonly<Record<NonNullable<Dataset["source"]>, string>> = {
  cube: "Metrics",
  warehouse: "SQL on warehouse tables",
  derived: "SQL on the steps above",
  python: "Python",
  function: "Function",
};

/** What a step is, in the words of its card. */
export const kindOf = ({ source }: Pick<Dataset, "source">): string => KINDS[source ?? "cube"];

/** What a step runs, as its card shows it, and whether that is SQL. */
export function codeOf(dataset: Dataset): { readonly text: string; readonly sql: boolean } {
  if (!isDerived(dataset)) {
    return { text: askedOf(dataset), sql: false };
  }
  if (!isPython(dataset)) {
    return { text: dataset.sql, sql: true };
  }
  return { text: dataset.source === "python" ? dataset.code : dataset.function, sql: false };
}

/** What the agent can make of a step, for other work to rely on, and how the person asks for it. */
export function reuseOf({
  name,
  dataset,
}: {
  readonly name: string;
  readonly dataset: Dataset;
}): { readonly label: string; readonly request: string } | undefined {
  // Metrics and saved functions are already what the others become.
  if (!isDerived(dataset) || dataset.source === "function") {
    return undefined;
  }
  return dataset.source === "python"
    ? { label: "Save as a function", request: `Save the step ${name} as a function.` }
    : { label: "Make a metric", request: `Make the step ${name} a metric.` };
}

type CubeDataset = Extract<Dataset, { source?: "cube" }>;

/** The members a step asks for, a line for each part of the question. */
function askedOf({ measures, dimensions, segments, timeDimension, filters }: CubeDataset): string {
  const time =
    timeDimension === undefined
      ? undefined
      : [timeDimension.dimension, timeDimension.granularity, timeDimension.dateRange].flatMap(
          (part) =>
            part === undefined ? [] : typeof part === "string" ? part : JSON.stringify(part),
        );
  const lines: readonly (readonly [string, string | undefined])[] = [
    ["Metrics", measures?.join(", ")],
    ["By", dimensions?.join(", ")],
    ["Dates", time?.join(", ")],
    ["Segments", segments?.join(", ")],
    ["Filters", filters === undefined ? undefined : JSON.stringify(filters)],
  ];
  return lines
    .flatMap(([label, value]) => (value === undefined || value === "" ? [] : `${label}: ${value}`))
    .join("\n");
}
