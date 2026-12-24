// Where source.* finds the connector library and settings folder.
import { realpath } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { ifMissing } from "../repo/files.ts";
import type { Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import type { SourceSetup } from "./library.ts";

/** The library and settings folder, or not_set_up where there are none. */
export function sourcesOf(context: Context): SourceSetup {
  return required(
    context.sources,
    "Sources aren't set up here. Set DIPPER_CONNECTORS_CONTRACT and DIPPER_SOURCE_SETTINGS_DIR.",
  );
}

/** Check the nearest existing ancestor before creating or modifying anything in the settings folder. */
export async function credentialDirectory(context: Context): Promise<string> {
  const folder = resolve(sourcesOf(context).settingsDir);
  const repo = await realpath(context.repoDir);
  let ancestor = folder;
  let path = await realpath(ancestor).catch(ifMissing(undefined));
  while (path === undefined) {
    ancestor = dirname(ancestor);
    path = await realpath(ancestor).catch(ifMissing(undefined));
  }
  if (path === repo || path.startsWith(repo + sep)) {
    throw new CommandError(
      "invalid_file",
      "Keep the source credentials folder outside the client repository.",
    );
  }
  return folder;
}
