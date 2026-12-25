// What the page sends a custom component's frame: the results of the datasets the card names, the
// inputs it may read, its settings, and the theme's colors
// (concept/custom-components.md#what-the-code-receives).
import {
  custom,
  inputsRead,
  optionValues,
  startValue,
  type App,
  type ComponentOptions,
  type CustomComponent,
  type OptionValue,
} from "@dipper/core/browser";
import { Value } from "typebox/value";
import type { DatasetAnswer, Inputs } from "../../../api.ts";
import type { Load } from "../../../data/load.ts";
import type { Page } from "../../../page.ts";

type Dates = DatasetAnswer["current"]["dates"];
type Rows = DatasetAnswer["current"]["rows"];

interface SentDataset {
  readonly columns: DatasetAnswer["columns"];
  readonly rows: Rows;
  readonly dates: Dates;
  readonly truncated: boolean;
  readonly comparison: { rows: Rows; dates: Dates; truncated: boolean } | null;
  readonly asOf: string | null;
}

interface Results {
  readonly data: SentDataset | null;
  readonly datasets: Readonly<Record<string, SentDataset>>;
}

export interface Sent extends Results {
  /** Newer results are on their way for these inputs. */
  readonly loading: boolean;
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly options: Readonly<Record<string, OptionValue | null>>;
  readonly colors: Page["slotMap"];
}

function sentDataset({ columns, current, comparison, asOf }: DatasetAnswer): SentDataset {
  return {
    columns,
    rows: current.rows,
    dates: current.dates,
    truncated: current.truncated,
    comparison:
      comparison === null
        ? null
        : {
            rows: comparison.rows,
            dates: comparison.dates,
            truncated: comparison.truncated,
          },
    asOf: asOf ?? null,
  };
}

type Declared = Pick<App, "inputs" | "datasets">;

/** The inputs the card's datasets read. */
const readBy = ({ datasets = {} }: Declared, component: CustomComponent): string[] =>
  custom.datasets(component).flatMap((name) => inputsRead(datasets, name));

/** The values of the inputs the card's datasets read and those it may set, with their defaults. */
export function inputsOf(
  app: Declared,
  component: CustomComponent,
  values: Inputs,
): Record<string, unknown> {
  const { inputs: declared = {} } = app;
  const names = new Set([...readBy(app, component), ...(component.sets ?? [])]);
  return Object.fromEntries(
    [...names].flatMap((name) => {
      const input = declared[name];
      return input === undefined
        ? []
        : [[name, Object.hasOwn(values, name) ? values[name] : startValue(input)]];
    }),
  );
}

export type CardData = Load<ReadonlyMap<string, DatasetAnswer>>;

/** The card's datasets as one load: failed when one failed, and loaded once all are. */
export function dataOf(component: CustomComponent, datasets: Page["datasets"]): CardData {
  const loaded = new Map<string, DatasetAnswer>();
  let waiting = false;
  for (const name of custom.datasets(component)) {
    const load = datasets.get(name);
    if (load?.state === "failed") {
      return load;
    }
    if (load?.state === "loaded") {
      loaded.set(name, load.value);
    } else {
      waiting = true;
    }
  }
  return waiting ? { state: "loading" } : { state: "loaded", value: loaded };
}

export function resultsOf(
  { dataset, also = [] }: CustomComponent,
  data: ReadonlyMap<string, DatasetAnswer>,
): Results {
  const main = dataset === undefined ? undefined : data.get(dataset);
  return {
    data: main === undefined ? null : sentDataset(main),
    datasets: Object.fromEntries(
      also.flatMap((name) => {
        const answer = data.get(name);
        return answer === undefined ? [] : [[name, sentDataset(answer)]];
      }),
    ),
  };
}

export interface Now extends Pick<Page, "app" | "inputs" | "slotMap"> {
  readonly component: CustomComponent;
  /** What the code's options.json declares. */
  readonly declared: ComponentOptions;
  /** The newest results, or undefined while they load. */
  readonly results: Results | undefined;
  /** Values the card has just set, which the page may not have yet. */
  readonly held: Inputs;
}

/**
 * What the frame should hold now: the current inputs at once, with the last results until newer
 * ones arrive. The same object as `last` when nothing changed, and undefined before the first
 * results.
 */
export function sentNow(now: Now, last: Sent | undefined): Sent | undefined {
  const { app, component, inputs, held, declared, slotMap } = now;
  const results = now.results ?? last;
  if (results === undefined) {
    return undefined;
  }
  const ahead = (name: string): boolean =>
    Object.hasOwn(held, name) && !Value.Equal(held[name], inputs[name]);
  const next: Sent = {
    data: results.data,
    datasets: results.datasets,
    loading: now.results === undefined || readBy(app, component).some(ahead),
    inputs: inputsOf(app, component, { ...inputs, ...held }),
    defaults: inputsOf(app, component, {}),
    options: optionValues(declared, component.options),
    colors: slotMap,
  };
  return last !== undefined && Object.keys(changedParts(last, next)).length === 0 ? last : next;
}

const changed = (
  before: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(next).filter(
      ([name, value]) => before[name] !== value && !Value.Equal(before[name], value),
    ),
  );

/**
 * The parts of `next` a frame that holds `before` lacks, and of the datasets only the new ones, with
 * undefined for one the card no longer reads.
 */
export function changedParts(before: Sent | undefined, next: Sent): Record<string, unknown> {
  if (before === undefined) {
    return { ...next };
  }
  const { datasets: had, ...held } = before;
  const { datasets, ...parts } = next;
  const gone = Object.keys(had).filter((name) => !Object.hasOwn(datasets, name));
  const newer = {
    ...changed(had, datasets),
    ...Object.fromEntries(gone.map((name) => [name, undefined])),
  };
  return {
    ...changed(held, parts),
    ...(Object.keys(newer).length === 0 ? {} : { datasets: newer }),
  };
}
