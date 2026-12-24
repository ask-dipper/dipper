// Keys dataset requests by the input values the datasets actually read, including upstreams.
import { datasetsRead, inputsRead, type App } from "@dipper/core/browser";
import type { Inputs } from "../api.ts";

/** Missing values use the app's default. A value explicitly cleared to null is still a change. */
export function datasetInputsKey(app: App, names: readonly string[], inputs: Inputs): string {
  const datasets = app.datasets ?? {};
  const sources = new Set(names.flatMap((name) => [name, ...datasetsRead(datasets, name)]));
  const read = new Set(names.flatMap((name) => inputsRead(datasets, name)));
  return JSON.stringify([
    [...sources].map((name) => [name, datasets[name]]),
    [...read]
      .sort()
      .map((name) => [
        name,
        Object.hasOwn(inputs, name),
        Object.hasOwn(inputs, name)
          ? inputs[name]
          : (app.inputs?.[name]?.rule ?? app.inputs?.[name]?.default),
      ]),
  ]);
}
