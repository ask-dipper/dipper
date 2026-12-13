// Moves a configured source's first day earlier without changing its schedules or starting a run.
import Type from "typebox";
import { Value } from "typebox/value";
import { isScalar } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { Day, historyGoing, type LoadHistory } from "./history.ts";
import type { LoadRunner } from "./runner.ts";
import { changeLoadConfiguration } from "./configuration.ts";
import { readClientYaml } from "./current.ts";
import { historiesOf, loadsOf } from "./guard.ts";
import { checkBlock, clientBlocks, parseClientYaml, sourceBlock } from "../sources/client-yaml.ts";
import { readLibrary } from "../sources/library.ts";
import { placementOf, type Placement } from "../sources/placement.ts";

const START = "history_start";
const FLOOR = "retain_from";
const Settings = Type.Record(Type.String(), Type.Unknown());

interface HistorySetting {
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

function withStart(text: string | undefined, source: Placement, from: string, to: string): string {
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

interface Extension extends HistorySetting {
  readonly load: string;
  readonly location: string;
  readonly from: string;
}

async function observed(context: Context, runner: LoadRunner, edit: Extension, first: string) {
  try {
    const reload = await runner.reload(
      { location: edit.location, settled: (loads) => loads.some(({ name }) => name === edit.load) },
      context.signal,
    );
    if (!reload.ok) {
      return reload;
    }
    const history = await historiesOf(context).read(edit.load, context.signal);
    return history.days?.first === first
      ? ({ ok: true, history } as const)
      : ({
          ok: false,
          reason: `Its first available day is still ${history.days?.first ?? "unknown"}, not ${first}.`,
        } as const);
  } catch (error) {
    if (error instanceof CommandError) {
      return { ok: false, reason: error.message } as const;
    }
    throw error;
  }
}

async function extend(context: Context, edit: Extension): Promise<LoadHistory> {
  const { source, first, from } = edit;
  const changed = await changeLoadConfiguration(
    context,
    (text) => ({
      text: withStart(text, source, first, from),
      message: `Extend ${source.label} history to ${from}`,
      result: {
        undo: (now) => withStart(now, source, from, first),
        message: `Put back ${source.label} history start at ${first}`,
        reload: async (runner) => observed(context, runner, edit, first),
        restored: `Dipper put back ${first} in client.yaml.`,
      },
    }),
    async (runner) => {
      const seen = await observed(context, runner, edit, from);
      return seen.ok ? { result: seen.history } : seen;
    },
    `Dagster couldn’t verify the new history start for ${source.label}`,
  );
  if (changed === undefined) {
    throw new CommandError("not_set_up", "Loads aren’t set up here. Set DIPPER_DAGSTER_URL.");
  }
  const { retainFrom } = edit;
  return retainFrom === undefined
    ? { ...changed, canExtend: true }
    : { ...changed, retainFrom, canExtend: from > retainFrom };
}

export async function extendHistory(
  context: Context,
  load: string,
  from: string,
): Promise<LoadHistory> {
  const runner = loadsOf(context);
  const history = await historiesOf(context).read(load, context.signal);
  const setting = await historySetting(context, history);
  if (setting === undefined) {
    throw new CommandError(
      "invalid_input",
      "This load’s history start can’t be extended in Dipper.",
    );
  }
  mustBeEarlier(from, setting.first);
  mustRetain(from, setting.retainFrom);
  if (history.historyLoads.some(historyGoing)) {
    throw new CommandError(
      "conflict",
      "Wait for this load’s backfill to finish before extending history.",
    );
  }
  const found = (await runner.list(context.signal)).find(({ name }) => name === load);
  if (found === undefined) {
    throw new CommandError("not_found", `Dagster lists no load named ${load}.`);
  }
  return extend(context, { ...setting, load, location: found.location, from });
}

function mustBeEarlier(from: string, first: string): void {
  const date = new Date(`${from}T00:00:00Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== from ||
    from >= first
  ) {
    throw new CommandError("invalid_input", `Choose a valid date before ${first}.`);
  }
}
