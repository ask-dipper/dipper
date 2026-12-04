// Where each load's source comes from (concept/interface.md#data-health-page): Pipelines' standard
// library, with the connector its contract names, or a pipe of the client's own. The Data health
// page groups a connector's loads and marks the library's.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { connectionOfLoad } from "../sources/load-owner.ts";
import { presetOfLoad, readLibrary, TABLE, type Preset } from "../sources/library.ts";
import { readClientYaml } from "./current.ts";
import type { Load } from "./runner.ts";
import { connectorTitle } from "./titles.ts";

/** The library's sources, or none where this Dipper has no contract to read. */
async function libraryOf(context: Pick<Context, "sources">): Promise<readonly Preset[]> {
  if (context.sources === undefined) {
    return [];
  }
  try {
    return await readLibrary(context.sources);
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_set_up") {
      return [];
    }
    throw error;
  }
}

function withPreset(load: Load, presets: readonly Preset[], clientYaml: string | undefined): Load {
  if (load.name.startsWith("pipe_")) {
    return { ...load, origin: "pipe" };
  }
  const preset = presetOfLoad(presets, load.name);
  if (preset === undefined) {
    return load;
  }
  const { connector } = preset;
  const perTable = preset.loads.some((job) => job.includes(TABLE));
  const conn = perTable ? connectionOfLoad(preset, load.name, clientYaml) : undefined;
  return {
    ...load,
    origin: "library",
    ...(connector === undefined
      ? {}
      : { connector: { name: connector, title: connectorTitle(connector) } }),
    ...(conn === undefined ? {} : { connection: { name: conn, title: connectorTitle(conn) } }),
  };
}

/** The loads, each with where its source comes from. */
export async function withOrigins(
  context: Pick<Context, "sources"> & Partial<Pick<Context, "repoDir">>,
  loads: readonly Load[],
): Promise<Load[]> {
  const presets = await libraryOf(context);
  const needsYaml =
    context.repoDir !== undefined &&
    presets.some((preset) => preset.loads.some((job) => job.includes(TABLE)));
  const clientYaml = needsYaml ? await readClientYaml({ repoDir: context.repoDir }) : undefined;
  return loads.map((load) => withPreset(load, presets, clientYaml));
}

/** One load, as withOrigins gives it. */
export async function withOrigin(
  context: Pick<Context, "sources"> & Partial<Pick<Context, "repoDir">>,
  load: Load,
): Promise<Load> {
  const [found] = await withOrigins(context, [load]);
  return found ?? load;
}
