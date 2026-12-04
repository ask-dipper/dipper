// Each load as Dipper shows it, from load.list and the commands that change one: with the cadence
// client.yaml gives each schedule now, and where its source comes from.
import type { Context } from "../command.ts";
import type { Load } from "./runner.ts";
import { withCurrentCadence, withCurrentCadences } from "./current.ts";
import { withOrigin, withOrigins } from "./origin.ts";

type Reads = Pick<Context, "repoDir" | "sources">;

/** The loads as Dipper shows them. */
export async function loadsShown(context: Reads, loads: readonly Load[]): Promise<Load[]> {
  return withOrigins(context, await withCurrentCadences(context, loads));
}

/** One load as Dipper shows it. */
export async function loadShown(context: Reads, load: Load): Promise<Load> {
  return withOrigin(context, await withCurrentCadence(context, load));
}
