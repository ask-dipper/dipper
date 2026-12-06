// Keys dataset requests by the input values the datasets actually read, including upstreams.
import { inputsRead, type App } from "@dipper/core/browser";
import type { Inputs } from "../api.ts";

/** Missing values use the app's default. A value explicitly cleared to null is still a change. */
export function datasetInputsKey(
  datasets: App["datasets"],
  names: readonly string[],
  inputs: Inputs,
): string {
  const read = new Set(names.flatMap((name) => inputsRead(datasets ?? {}, name)));
  return JSON.stringify(
    [...read]
      .filter((name) => Object.hasOwn(inputs, name))
      .sort()
      .map((name) => [name, inputs[name]]),
  );
}
