import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readLibrary, type Preset } from "../sources/library.ts";
import { parseClientYaml } from "../sources/client-yaml.ts";
import { notes } from "./records.ts";
import { changeHomes } from "./lifecycle.ts";

/** Do not make a load with no watched connectors depend on the presence of the library. */
export async function watched(ctx: Context): Promise<readonly Preset[]> {
  if (ctx.libraryDir === undefined || ctx.sources === undefined) {
    return [];
  }
  const homes = new Set(
    notes
      .list(ctx)
      .filter((n) => n.current.onChange)
      .map((n) => n.current.home),
  );
  if (![...homes].some((id) => id.startsWith("connector:"))) {
    return [];
  }
  try {
    const presets = await readLibrary(ctx.sources);
    return presets.filter(
      (p) => p.connector !== undefined && homes.has(`connector:${p.connector}`),
    );
  } catch (error) {
    if (
      error instanceof CommandError &&
      (error.code === "not_set_up" || error.code === "upstream")
    ) {
      return [];
    }
    throw error;
  }
}

export function changedSources(
  presets: readonly Preset[],
  before: string | undefined,
  after: string | undefined,
): readonly Preset[] {
  if (presets.length === 0 || before === after) {
    return [];
  }
  const old = parseClientYaml(before ?? "{}");
  const next = parseClientYaml(after ?? "{}");
  return presets.filter(({ source }) => {
    const path = ["sources", source];
    return (
      old.hasIn(path) !== next.hasIn(path) ||
      JSON.stringify(old.getIn(path)) !== JSON.stringify(next.getIn(path))
    );
  });
}
export function changeConnectors(ctx: Context, presets: readonly Preset[]): void {
  const homes = presets.flatMap((p) =>
    p.connector === undefined ? [] : [`connector:${p.connector}`],
  );
  if (homes.length > 0) {
    changeHomes(ctx, homes);
  }
}
