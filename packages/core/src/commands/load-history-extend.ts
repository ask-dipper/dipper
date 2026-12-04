// Moves a configured source's first day earlier without changing its schedules or starting a run.
import Type from "typebox";
import { Value } from "typebox/value";
import { isScalar, parseDocument } from "yaml";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { Day, LoadHistory } from "../loads/history.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { historiesOf, loadsOf } from "../loads/guard.ts";
import { checkBlock, namesUnder } from "../sources/client-yaml.ts";
import { readLibrary } from "../sources/library.ts";
import { placementOf, type Placement } from "../sources/placement.ts";
import { sourceBlock } from "../sources/schedule.ts";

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

const busy = (history: LoadHistory): boolean =>
  history.historyLoads.some(({ status }) => status === "running" || status === "canceling");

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
  const candidates = presets
    .filter(({ settings }) => settings.includes(START))
    .flatMap((preset) =>
      preset.connections
        ? namesUnder(text, ["sources", preset.source]).map((connection) =>
            placementOf(preset, connection),
          )
        : [placementOf(preset, undefined)],
    );
  for (const source of candidates) {
    if (!source.loads.includes(history.load)) {
      continue;
    }
    const block = sourceBlock(text, source.path);
    if (Value.Check(Settings, block) && block[START] === first) {
      return { source, first, retainFrom: floorOf(block) };
    }
  }
  return undefined;
}

function withStart(text: string | undefined, source: Placement, from: string, to: string): string {
  const block = sourceBlock(text, source.path);
  if (!Value.Check(Settings, block) || block[START] !== from) {
    throw new CommandError(
      "conflict",
      "The source’s history start changed. Read its history again.",
    );
  }
  mustRetain(to, floorOf(block));
  checkBlock(source, { ...block, [START]: to });
  const doc = parseDocument(text ?? "");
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

export const loadHistoryExtend = defineCommand({
  name: "load.history.extend",
  description:
    "Moves the first available day of a configured load earlier, for Developers, when load.history says canExtend. Commits the new start in client.yaml and verifies that Dagster loaded it. Does not start a backfill or change any schedule. Refused while a backfill for the load is active. Returns the updated history.",
  guidance:
    "Use when someone wants to load days before the current history start. Read load.history first. Ask the person to confirm the current and earlier dates and say that saving does not start a backfill. After saving, offer load.history.start separately; never start it as part of the date change.",
  input: Type.Object(
    { load: Type.String({ description: "The load’s name, as load.history gives it." }), from: Day },
    { additionalProperties: false },
  ),
  output: LoadHistory,
  effects: "write",
  mcp: false,
  role: "developer",
  run: async ({ load, from }, context) => {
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
    if (busy(history)) {
      throw new CommandError(
        "conflict",
        "Wait for this load’s backfill to finish before extending history.",
      );
    }
    const found = (await runner.list(context.signal)).find(({ name }) => name === load);
    if (found === undefined) {
      throw new CommandError("not_found", `Dagster lists no load named ${load}.`);
    }
    return { result: await extend(context, { ...setting, load, location: found.location, from }) };
  },
});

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
