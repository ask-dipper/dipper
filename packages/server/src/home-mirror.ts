// Opens the Home mirror (concept/interface.md#home-mirror), a DuckDB file in the stack's data
// folder. Only this process does, since DuckDB lets one process write a file, so only its timers
// and the commands it runs refresh the mirror.
import { privateHomeMirror, type Config, type HomeMirror } from "@dipper/core";
import { errorName, log } from "./telemetry/log.ts";

/**
 * The mirror in the stack's data folder, or undefined for a server with no folder to keep it in.
 * Also undefined when the file can't be opened, as when a second server on this machine already
 * holds it: this one then reads each tile from Cube, and says so once.
 */
export async function openHomeMirror(config: Config): Promise<HomeMirror | undefined> {
  if (config.dataDir === undefined) {
    return undefined;
  }
  try {
    return await privateHomeMirror(config.dataDir);
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    log("warn", "home_mirror_off", { error: errorName(error) });
    return undefined;
  }
}
