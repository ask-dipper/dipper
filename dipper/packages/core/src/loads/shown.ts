// Each load as Dipper shows it, from load.list and the commands that change one: with the cadence
// client.yaml gives each schedule now, and where its source comes from.
import type { Context } from "../command.ts";
import { ifRefused } from "../errors.ts";
import { clientBlocks, type ClientBlocks } from "../toolkit/client-yaml.ts";
import { connectionsIn, type ConnectionOfLoad } from "./load-owner.ts";
import { presetOfLoad, readLibrary, type Preset } from "../toolkit/library.ts";
import { hasPerTableLoads, placementOf } from "../toolkit/placement.ts";
import { readClientYaml, withCurrent } from "./current.ts";
import { scheduleSettings } from "./client-yaml.ts";
import type { Load } from "./runner.ts";
import { connectorTitle } from "./titles.ts";

/** The library's sources, or none where this Dipper has no contract to read. */
async function libraryOf(context: Pick<Context, "sources">): Promise<readonly Preset[]> {
  return context.sources === undefined
    ? []
    : readLibrary(context.sources).catch(ifRefused<readonly Preset[]>([], "not_set_up"));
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

type Reads = Pick<Context, "repoDir" | "sources">;

/** The loads as Dipper shows them. */
export async function loadsShown(context: Reads, loads: readonly Load[]): Promise<Load[]> {
  const timed = loads.some((load) =>
    load.schedules.some(
      ({ cadence, timeSetting }) => cadence !== undefined || timeSetting !== undefined,
    ),
  );
  const settings = scheduleSettings(timed ? await readClientYaml(context) : undefined);
  const presets = await libraryOf(context);
  // Timed loads already read and checked the file. An origin alone only needs a
  // best-effort lookup, and some lists never need the file at all.
  const readForOrigins =
    !timed &&
    presets.length > 0 &&
    (presets.some(hasPerTableLoads) || loads.some((load) => !load.schedules.length));
  const blocks = readForOrigins ? clientBlocks(await readClientYaml(context)) : settings.blocks;
  const connectionOf = connectionsIn(blocks);
  return loads.map((load) =>
    withPreset(withCurrent(load, settings), presets, connectionOf, blocks),
  );
}

/** One load as Dipper shows it. */
export async function loadShown(context: Reads, load: Load): Promise<Load> {
  const [shown] = await loadsShown(context, [load]);
  return shown ?? load;
}
