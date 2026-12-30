// The keys source.key.list shows (concept/connectors.md#the-key): one for each settings file that
// something in client.yaml reads or that is set, whether the library's or a custom pipe's, with who
// set it and never the key.
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { connectorTitle } from "../loads/titles.ts";
import { PipeName } from "./schema.ts";
import { findKeyed, pipeReading } from "./keys.ts";
import { clientBlocks, type ClientBlocks } from "../toolkit/client-yaml.ts";
import { readConnectionNames, type NamesOfConnections } from "../toolkit/connection-names.ts";
import { credentialFiles } from "../sources/credential-files.ts";
import { keyStatus } from "../sources/keys.ts";
import { presetOfFile, readLibrary, type Preset } from "../toolkit/library.ts";
import {
  connectionOfFile,
  isConnectionName,
  placementOf,
  type Placement,
} from "../toolkit/placement.ts";
import type { SourceKey, SourceKeyList } from "../sources/schemas.ts";
import { sourcesOf } from "../sources/setup.ts";

/** What the list is made from, read once. */
interface Found {
  readonly presets: readonly Preset[];
  readonly settingsDir: string;
  readonly blocks: ClientBlocks;
  /** The settings files there are, by name. */
  readonly files: readonly string[];
  readonly names: NamesOfConnections;
}

/** The library, or nothing where sources aren't set up here. */
async function libraryOf(context: Context): Promise<Preset[] | undefined> {
  try {
    return await readLibrary(sourcesOf(context));
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_set_up") {
      return undefined;
    }
    throw error;
  }
}

/** A name for a settings file: the tool's when several of its sources share the file. */
function labelOf({ presets, names }: Found, preset: Preset, connection?: string): string {
  const shared = presets.filter(({ file }) => file === preset.file).length > 1;
  const name = shared ? (preset.connector ?? preset.source) : preset.source;
  const called = connection === undefined ? undefined : names[`${preset.source}.${connection}`];
  if (called !== undefined) {
    return `${connectorTitle(name)} · ${called}`;
  }
  return connectorTitle(connection === undefined ? name : `${name}_${connection}`);
}

/** The source with named connections whose connection's key the file is, such as bigquery's vendor. */
function connectionReading(presets: readonly Preset[], file: string) {
  const preset = presetOfFile(presets, file);
  const connection = preset === undefined ? undefined : connectionOfFile(preset, file);
  return preset === undefined || connection === undefined ? undefined : { preset, connection };
}

/** Where a source's keys may be: its own file, or one for each connection listed or with a key. */
function placementsOf({ presets, blocks, files }: Found, preset: Preset): Placement[] {
  if (!preset.connections) {
    return [placementOf(preset, undefined)];
  }
  const listed = blocks.namesUnder(["sources", preset.source]).filter(isConnectionName);
  const keyed = files.flatMap((file) => {
    const read = connectionReading(presets, file);
    return read?.preset === preset ? [read.connection] : [];
  });
  return [...new Set([...listed, ...keyed])].map((each) => placementOf(preset, each));
}

/** The library's row for a file, or none when nothing on reads it and it isn't set. */
async function libraryKey(found: Found, all: readonly Placement[]): Promise<SourceKey[]> {
  const on = all.filter(({ path }) => found.blocks.has(path));
  const reading = on.length > 0 ? on : all;
  const [first] = reading;
  if (first === undefined || (on.length === 0 && !found.files.includes(first.file))) {
    return [];
  }
  const { preset, connection, file, label } = first;
  const called = connection === undefined ? undefined : found.names[label];
  const row = {
    source: preset.source,
    ...(connection === undefined ? {} : { connection }),
    ...(called === undefined ? {} : { connection_name: called }),
    label: labelOf(found, preset, connection),
    source_label: labelOf(found, preset),
    file,
    sources: reading.map((each) => each.preset.source),
    form: preset.form !== undefined,
    on: on.length > 0,
    pipe: false,
    ...(preset.connector === undefined ? {} : { connector: preset.connector }),
    key: await keyStatus(found.settingsDir, file),
  };
  return [row];
}

/**
 * One custom pipe's row, or none for a pipe that takes no key and has none. A pipe client.yaml
 * doesn't list shows only a key entered in Dipper: a file an operator wrote could be anything.
 */
async function pipeKey(context: Context, found: Found, pipe: string): Promise<SourceKey[]> {
  const on = found.blocks.has(["pipes", pipe]);
  const file = `${pipe}.json`;
  const key = await keyStatus(found.settingsDir, file);
  // A library source that came to read the same file has the name, so its form isn't the pipe's.
  const ours = presetOfFile(found.presets, file) === undefined;
  const preset = ours ? await findKeyed(context, found.presets, pipe) : undefined;
  const form = preset?.form !== undefined && preset.source === pipe;
  if (!(on ? form || key.set : key.setBy !== undefined)) {
    return [];
  }
  const label = connectorTitle(pipe);
  const row = { source: pipe, label, source_label: label, file, sources: [pipe] };
  return [{ ...row, form, on, pipe: true, key }];
}

/** The library's sources a key can be entered for, but that have no row, once for each file. */
function othersOf(found: Found, rows: readonly SourceKey[]): SourceKeyList["others"] {
  const offered = found.presets.filter(
    (preset, at) =>
      preset.form !== undefined &&
      found.presets.findIndex(({ file }) => file === preset.file) === at &&
      !rows.some(({ file }) => presetOfFile([preset], file) !== undefined),
  );
  return offered.map((preset) => ({
    source: preset.source,
    label: labelOf(found, preset),
    connections: preset.connections,
    ...(preset.form?.setup === undefined ? {} : { guided: true as const }),
  }));
}

/** On first, then by what people call it. */
const inOrder = (first: SourceKey, second: SourceKey): number =>
  Number(second.on) - Number(first.on) || first.label.localeCompare(second.label);

/** Every key the client's sources sign in with, and what else a key can be entered for. */
export async function listKeys(context: Context): Promise<SourceKeyList> {
  const presets = await libraryOf(context);
  if (presets === undefined) {
    return { set_up: false, connections: [], others: [] };
  }
  const { settingsDir } = sourcesOf(context);
  const [files, clientYaml, names] = await Promise.all([
    credentialFiles(settingsDir),
    readClientYaml(context),
    readConnectionNames(context.repoDir),
  ]);
  const found: Found = { presets, settingsDir, blocks: clientBlocks(clientYaml), files, names };
  const listed = found.blocks.namesUnder(["pipes"]);
  const left = files.filter((file) => presetOfFile(presets, file) === undefined).map(pipeReading);
  const pipes = [...new Set([...listed, ...left])].filter((name) => Value.Check(PipeName, name));
  const pipeFiles = new Set(listed.map((pipe) => `${pipe}.json`));
  const byFile = new Map<string, Placement[]>();
  for (const each of presets.flatMap((preset) => placementsOf(found, preset))) {
    // A pipe published before the library read the same file keeps its key.
    if (!pipeFiles.has(each.file)) {
      byFile.set(each.file, [...(byFile.get(each.file) ?? []), each]);
    }
  }
  const rows = await Promise.all([
    ...[...byFile.values()].map(async (all) => libraryKey(found, all)),
    ...pipes.map(async (pipe) => pipeKey(context, found, pipe)),
  ]);
  const connections = rows.flat().toSorted(inOrder);
  return { set_up: true, connections, others: othersOf(found, connections) };
}
