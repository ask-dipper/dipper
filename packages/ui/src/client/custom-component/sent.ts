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
import type { DatasetAnswer } from "../api.ts";
import type { Load } from "../data/load.ts";
import type { Page } from "../page.ts";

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

export interface Sent {
  readonly data: SentDataset | null;
  readonly datasets: Readonly<Record<string, SentDataset>>;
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

/** The values of the inputs the card's datasets read and those it may set, with their defaults. */
export function inputsOf(
  { inputs: declared = {}, datasets = {} }: Pick<App, "inputs" | "datasets">,
  component: CustomComponent,
  values: Page["inputs"],
): Record<string, unknown> {
  const names = new Set([
    ...custom.datasets(component).flatMap((name) => inputsRead(datasets, name)),
    ...(component.sets ?? []),
  ]);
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

export function sentTo(
  component: CustomComponent,
  data: ReadonlyMap<string, DatasetAnswer>,
  declared: ComponentOptions,
  { app, inputs, slotMap }: Pick<Page, "app" | "inputs" | "slotMap">,
): Sent {
  const main = component.dataset === undefined ? undefined : data.get(component.dataset);
  return {
    data: main === undefined ? null : sentDataset(main),
    datasets: Object.fromEntries(
      (component.also ?? []).flatMap((name) => {
        const answer = data.get(name);
        return answer === undefined ? [] : [[name, sentDataset(answer)]];
      }),
    ),
    inputs: inputsOf(app, component, inputs),
    options: optionValues(declared, component.options),
    colors: slotMap,
  };
}
