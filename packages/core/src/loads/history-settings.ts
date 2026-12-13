// The day range client.yaml allows for a source's history (concept/data-stack.md#history).
import Type from "typebox";
import { Value } from "typebox/value";
import { isScalar } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { Day, type LoadHistory } from "./history.ts";
import { readClientYaml } from "./current.ts";
import { checkBlock, clientBlocks, parseClientYaml, sourceBlock } from "../sources/client-yaml.ts";
import { readLibrary } from "../sources/library.ts";
import { placementOf, type Placement } from "../sources/placement.ts";

const START = "history_start";
const FLOOR = "retain_from";
const Settings = Type.Record(Type.String(), Type.Unknown());

export interface HistorySetting {
  readonly source: Placement;
  readonly first: string;
  readonly retainFrom: string | undefined;
}

function floorOf(block: Readonly<Record<string, unknown>>): string | undefined {
  const floor = block[FLOOR];
  return Value.Check(Day, floor) ? floor : undefined;
}

function mustRetain(from: string, floor: string | undefined): void {
  if (floor !== undefined && from < floor) {
    throw new CommandError("invalid_input", `Choose a day on or after the cutoff, ${floor}.`);
  }
}

/** Use only the day-based settings that agree with the current range in Dagster. */
export async function historySetting(
  context: Context,
  history: LoadHistory,
): Promise<HistorySetting | undefined> {
  const first = history.days?.first;
  if (first === undefined || context.sources === undefined || context.loads === undefined) {
    return undefined;
  }
  const text = await readClientYaml(context);
  if (text === undefined) {
    return undefined;
  }
  const presets = await readLibrary(context.sources);
  const blocks = clientBlocks(text);
  const candidates = presets
    .filter(({ settings }) => settings.includes(START))
    .flatMap((preset) =>
      preset.connections
        ? blocks
            .namesUnder(["sources", preset.source])
            .map((connection) => placementOf(preset, connection))
        : [placementOf(preset, undefined)],
    );
  for (const source of candidates) {
    if (!source.loads.includes(history.load)) {
      continue;
    }
    const block = sourceBlock(parseClientYaml(text), source.path);
    if (Value.Check(Settings, block) && block[START] === first) {
      return { source, first, retainFrom: floorOf(block) };
    }
  }
  return undefined;
}

/** Change the start on the current file, checking the cutoff again under the write lock. */
export function withHistoryStart(
  text: string | undefined,
  source: Placement,
  from: string,
  to: string,
): string {
  const doc = parseClientYaml(text);
  const block = sourceBlock(doc, source.path);
  if (!Value.Check(Settings, block) || block[START] !== from) {
    throw new CommandError(
      "conflict",
      "The source’s history start changed. Read its history again.",
    );
  }
  mustRetain(to, floorOf(block));
  checkBlock(source, { ...block, [START]: to });
  const node: unknown = doc.getIn([...source.path, START], true);
  if (!isScalar(node)) {
    throw new CommandError("invalid_input", "client.yaml must set the history start to one date.");
  }
  node.value = to;
  return doc.toString();
}

/** An earlier day is available until the first day reaches the saved cutoff. */
export function canExtend({
  first,
  retainFrom,
}: Pick<HistorySetting, "first" | "retainFrom">): boolean {
  return retainFrom === undefined || first > retainFrom;
}

/** Validate the requested day against the currently configured range. */
export function checkExtension(from: string, { first, retainFrom }: HistorySetting): void {
  const date = new Date(`${from}T00:00:00Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== from ||
    from >= first
  ) {
    throw new CommandError("invalid_input", `Choose a valid date before ${first}.`);
  }
  mustRetain(from, retainFrom);
}
