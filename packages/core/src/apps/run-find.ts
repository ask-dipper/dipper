// Lookup helper shared by dataset runners and split discovery to avoid circular imports.
import { CommandError } from "../errors.ts";
import type { App, Dataset } from "@dipper/contracts";

/** The app's dataset of that name. Throws not_found if it has none. */
export function findDataset(app: App, name: string): Dataset {
  const dataset = Object.hasOwn(app.datasets ?? {}, name) ? app.datasets?.[name] : undefined;
  if (dataset === undefined) {
    throw new CommandError("not_found", `App ${app.id} has no dataset ${name}.`);
  }
  return dataset;
}
