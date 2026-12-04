// Where source.* finds Pipelines' library and settings folder.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { SourceSetup } from "./library.ts";

/** The library and settings folder, or not_set_up where there are none. */
export function sourcesOf(context: Context): SourceSetup {
  if (context.sources === undefined) {
    throw new CommandError(
      "not_set_up",
      "Sources aren't set up here. Set DIPPER_PIPELINES_CONTRACT and DIPPER_SOURCE_SETTINGS_DIR.",
    );
  }
  return context.sources;
}
