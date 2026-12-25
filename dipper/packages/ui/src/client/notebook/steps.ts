// A notebook's steps, as its page lists them (concept/notebooks.md#steps): its text and datasets in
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
  Object.keys(datasets).forEach(add);
  return order.flatMap((each): Step[] => {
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

/**
 * The notebook with a table for each step nothing shows, so the page reads every step's rows. Its
 * components go one under the other, so its steps keep the order they had.
 */
export function withEveryStep(app: App): App {
  const layout = stepsOf(app)
    .flatMap((step) => (step.kind === "text" ? [step.component] : step.components))
    .map((component, y) => ({ ...component, at: { x: 0, w: 12, h: 16, ...component.at, y } }));
  return { ...app, layout };
}

const KINDS: Readonly<Record<NonNullable<Dataset["source"]>, string>> = {
  cube: "Metrics",
  warehouse: "SQL on warehouse tables",
  derived: "SQL on the steps above",
  python: "Python",
  function: "Function",
};

/** What a step is, in the words of its card. */
export const kindOf = ({ source }: Dataset): string => KINDS[source ?? "cube"];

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
