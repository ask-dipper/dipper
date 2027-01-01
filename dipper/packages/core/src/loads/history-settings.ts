// The day range client.yaml allows for a source's history (concept/data-stack.md#history).
import Type from "typebox";
import { Value } from "typebox/value";
import { isScalar } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { LoadHistory } from "./history.ts";
import { readClientYaml } from "./current.ts";
import { checkBlock, clientBlocks, parseClientYaml, sourceBlock } from "../toolkit/client-yaml.ts";
import { historyReader } from "../toolkit/library.ts";
import { placementOf, type Placement } from "../toolkit/placement.ts";

const START = "history_start";
const Settings = Type.Record(Type.String(), Type.Unknown());

export interface HistorySetting {
  readonly source: Placement;
  readonly first: string;
}

function matchingSettings(text: string | undefined, source: Placement, first: string) {
  const doc = parseClientYaml(text);
  const block = sourceBlock(doc, source.path);
  if (!Value.Check(Settings, block) || block[START] !== first) {
    return undefined;
  }
  return { doc, block };
}

/** Use only the day-based settings that agree with the current range in Dagster. */
export async function historySetting(
  context: Context,
  history: LoadHistory,
  read = historyReader(context.sources),
): Promise<HistorySetting | undefined> {
  const first = history.days?.first;
  if (first === undefined || read === undefined || context.loads === undefined) {
    return undefined;
  }
  const text = await readClientYaml(context);
  if (text === undefined) {
    return undefined;
  }
  const { presets } = await read();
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
    if (matchingSettings(text, source, first) !== undefined) {
      return { source, first };
    }
  }
  return undefined;
}

/** Change the start on the current file. */
export function withHistoryStart(
  text: string | undefined,
  source: Placement,
  from: string,
  to: string,
): string {
  const settings = matchingSettings(text, source, from);
  if (settings === undefined) {
    throw new CommandError(
      "conflict",
      "The source’s history start changed. Read its history again.",
    );
  }
  const { doc, block } = settings;
  checkBlock(source, { ...block, [START]: to });
  const node: unknown = doc.getIn([...source.path, START], true);
  if (!isScalar(node)) {
    throw new CommandError("invalid_input", "client.yaml must set the history start to one date.");
  }
  node.value = to;
  return doc.toString();
}

/** Validate the requested day against the currently configured range. */
export function checkExtension(from: string, { first }: HistorySetting): void {
  if (from >= first) {
    throw new CommandError("invalid_input", `Choose a date before ${first}.`);
  }
}
