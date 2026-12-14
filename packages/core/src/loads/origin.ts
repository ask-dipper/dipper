// Where each load's source comes from (concept/interface.md#data-health-page): Pipelines' standard
// library, with the connector its contract names, or a pipe of the client's own. The Data health
// page groups a connector's loads and marks the library's.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { clientBlocks, type ClientBlocks } from "../sources/client-yaml.ts";
import { connectionsIn, type ConnectionOfLoad } from "../sources/load-owner.ts";
import { presetOfLoad, readLibrary, type Preset } from "../sources/library.ts";
import { hasPerTableLoads, placementOf } from "../sources/placement.ts";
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

function firstSchedule(
  load: Load,
  preset: Preset,
  connection: string | undefined,
  blocks: ClientBlocks,
): Load["firstSchedule"] {
  if (
    load.schedules.length ||
    !preset.cadences.length ||
    !preset.settings.includes("schedule") ||
    (preset.connections && connection === undefined)
  ) {
    return undefined;
  }
  const { path } = placementOf(preset, connection);
  if (!blocks.has(path) || blocks.has([...path, "schedule"])) {
    return undefined;
  }
  return {
    source: preset.source,
    ...(connection === undefined ? {} : { connection }),
    ...(hasPerTableLoads(preset) ? { perTable: true } : {}),
    cadences: [...preset.cadences],
  };
}

function withPreset(
  load: Load,
  presets: readonly Preset[],
  connectionOf: ConnectionOfLoad,
  blocks: ClientBlocks,
): Load {
  if (load.name.startsWith("pipe_")) {
    return { ...load, origin: "pipe" };
  }
  const preset = presetOfLoad(presets, load.name);
  if (preset === undefined) {
    return load;
  }
  const { connector } = preset;
  const connection = connectionOf(preset, load.name);
  const conn = hasPerTableLoads(preset) ? connection : undefined;
  const first = firstSchedule(load, preset, connection, blocks);
  return {
    ...load,
    origin: "library",
    ...(first === undefined ? {} : { firstSchedule: first }),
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
    presets.length > 0 &&
    (presets.some(hasPerTableLoads) || loads.some((load) => !load.schedules.length));
  const clientYaml = needsYaml ? await readClientYaml({ repoDir: context.repoDir }) : undefined;
  const blocks = clientBlocks(clientYaml);
  const connectionOf = connectionsIn(blocks);
  return loads.map((load) => withPreset(load, presets, connectionOf, blocks));
}

/** One load, as withOrigins gives it. */
export async function withOrigin(
  context: Pick<Context, "sources"> & Partial<Pick<Context, "repoDir">>,
  load: Load,
): Promise<Load> {
  const [found] = await withOrigins(context, [load]);
  return found ?? load;
}
