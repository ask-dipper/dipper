// Each load as Dipper shows it, from load.list and the commands that change one: with the cadence
// client.yaml gives each schedule now, and where its source comes from.
import type { Context } from "../command.ts";
import { ifRefused } from "../errors.ts";
import { clientBlocks, type ClientBlocks } from "../toolkit/client-yaml.ts";
import { connectionsIn, type ConnectionOfLoad } from "./load-owner.ts";
import { fillsTemplate, presetOfLoad, readLibrary, type Preset } from "../toolkit/library.ts";
import { hasPerTableLoads, placementOf } from "../toolkit/placement.ts";
import { readClientYaml, withCurrent } from "./current.ts";
import { scheduleSettings } from "./client-yaml.ts";
import type { Load } from "./runner.ts";
import { readConnectionNames, type NamesOfConnections } from "../toolkit/connection-names.ts";
import { connectorTitle, namedLoadTitle } from "./titles.ts";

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

/** The job's name for people where its connection has one, or undefined to keep the job's own. */
function titleByName(
  job: string,
  preset: Preset,
  connection: string | undefined,
  names: NamesOfConnections,
): string | undefined {
  const name = connection === undefined ? undefined : names[`${preset.source}.${connection}`];
  const template = preset.loads.find((each) => fillsTemplate(each, job));
  return connection === undefined || name === undefined || template === undefined
    ? undefined
    : namedLoadTitle(job, { template, connection, name });
}

/** What a list of loads is shown with, read once. */
interface Known {
  readonly presets: readonly Preset[];
  readonly connectionOf: ConnectionOfLoad;
  readonly blocks: ClientBlocks;
  readonly names: NamesOfConnections;
}

function withPreset(load: Load, { presets, connectionOf, blocks, names }: Known): Load {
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
  const title = titleByName(load.name, preset, connection, names);
  return {
    ...load,
    origin: "library",
    ...(title === undefined ? {} : { title }),
    ...(first === undefined ? {} : { firstSchedule: first }),
    ...(connector === undefined
      ? {}
      : { connector: { name: connector, title: connectorTitle(connector) } }),
    ...(conn === undefined
      ? {}
      : {
          connection: {
            name: conn,
            title: names[`${preset.source}.${conn}`] ?? connectorTitle(conn),
          },
        }),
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
  const names = presets.length === 0 ? {} : await readConnectionNames(context.repoDir);
  const known = { presets, connectionOf: connectionsIn(blocks), blocks, names };
  return loads.map((load) => withPreset(withCurrent(load, settings), known));
}

/** One load as Dipper shows it. */
export async function loadShown(context: Reads, load: Load): Promise<Load> {
  const [shown] = await loadsShown(context, [load]);
  return shown ?? load;
}

/** The job's name for people where someone has named its connection, or undefined for any other. */
export async function namedTitleOf(context: Reads, job: string): Promise<string | undefined> {
  const names = await readConnectionNames(context.repoDir);
  if (Object.keys(names).length === 0) {
    return undefined;
  }
  const preset = presetOfLoad(await libraryOf(context), job);
  if (preset === undefined) {
    return undefined;
  }
  const connectionOf = connectionsIn(clientBlocks(await readClientYaml(context)));
  return titleByName(job, preset, connectionOf(preset, job), names);
}
