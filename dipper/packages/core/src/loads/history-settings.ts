// The day range client.yaml allows for a source's history (concept/data-stack.md#history).
import Type from "typebox";
import { Value } from "typebox/value";
import { isScalar } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { Day, type LoadHistory } from "./history.ts";
import { readClientYaml } from "./current.ts";
import { checkBlock, clientBlocks, parseClientYaml, sourceBlock } from "../toolkit/client-yaml.ts";
import { historyReader } from "../toolkit/library.ts";
import { TRIM_JOB } from "./drop-runner.ts";
import { placementOf, type Placement } from "../toolkit/placement.ts";

const START = "history_start";
const FLOOR = "retain_from";
const Settings = Type.Record(Type.String(), Type.Unknown());

export interface HistorySetting {
  readonly source: Placement;
  readonly first: string;
  readonly retainFrom: string | undefined;
  readonly trimWarnings: readonly string[] | undefined;
}

function matchingSettings(text: string | undefined, source: Placement, first: string) {
  const doc = parseClientYaml(text);
  const block = sourceBlock(doc, source.path);
  if (!Value.Check(Settings, block) || block[START] !== first) {
    return undefined;
  }
  const floor = block[FLOOR];
  return { doc, block, retainFrom: Value.Check(Day, floor) ? floor : undefined };
}

function mustRetain(change: "extend" | "trim", day: string, floor: string | undefined): void {
  if (floor !== undefined && day < floor) {
    const message =
      change === "trim"
        ? "A history trim cannot lower the saved cutoff."
        : `Choose a day on or after the cutoff, ${floor}.`;
    throw new CommandError("invalid_input", message);
  }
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
  const { presets, trimWarnings } = await read();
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
    const settings = matchingSettings(text, source, first);
    if (settings !== undefined) {
      return {
        source,
        first,
        retainFrom: settings.retainFrom,
        trimWarnings: trimWarnings(TRIM_JOB, source.label),
      };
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
  const settings = matchingSettings(text, source, from);
  if (settings === undefined) {
    throw new CommandError(
      "conflict",
      "The source’s history start changed. Read its history again.",
    );
  }
  const { doc, block, retainFrom } = settings;
  mustRetain("extend", to, retainFrom);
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
  mustRetain("extend", from, retainFrom);
}

export interface TrimEdit {
  readonly label: string;
  readonly cutoff: string;
  /** The first day the edit saves and Dagster must report after reloading. */
  readonly first: string;
  readonly apply: (text: string | undefined) => string;
}

/** Plan before review. Recheck the current file under the write lock. A retry may need no edit. */
export function planHistoryTrim(
  { source, first, retainFrom }: HistorySetting,
  cutoff: string,
): TrimEdit | undefined {
  mustRetain("trim", cutoff, retainFrom);
  if (retainFrom === cutoff) {
    return undefined;
  }
  const next = first > cutoff ? first : cutoff;
  return {
    label: source.label,
    cutoff,
    first: next,
    apply(text) {
      const settings = matchingSettings(text, source, first);
      if (settings === undefined) {
        throw new CommandError(
          "conflict",
          "The source's history settings changed. Preview the trim again.",
        );
      }
      mustRetain("trim", cutoff, settings.retainFrom);
      const { doc, block } = settings;
      checkBlock(source, { ...block, [START]: next, [FLOOR]: cutoff });
      doc.setIn([...source.path, FLOOR], cutoff);
      doc.setIn([...source.path, START], next);
      return doc.toString();
    },
  };
}
