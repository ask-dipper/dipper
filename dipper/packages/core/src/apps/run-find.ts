// Lookup helper shared by dataset runners and split discovery to avoid circular imports.
import { CommandError } from "../errors.ts";
import type { App, Dataset } from "@dipper/contracts";

/** The app's dataset of that name. Throws not_found if it has none. */
export function findDataset(app: App, name: string): Dataset {
  const datasets = app.datasets ?? {};
  const dataset = Object.hasOwn(datasets, name) ? datasets[name] : undefined;
  if (dataset === undefined) {
    const names = Object.keys(datasets).toSorted();
    const available =
      names.length === 0 ? "It has no datasets." : `Valid datasets: ${names.join(", ")}.`;
    throw new CommandError("not_found", `App ${app.id} has no dataset ${name}. ${available}`);
  }
  return dataset;
}
