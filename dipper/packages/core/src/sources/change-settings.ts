// Changing the settings of a source that is on, or of one of its tables
// (concept/connectors.md#changing-a-sources-settings). A setting that says which data a table
// holds changes only while nothing is loaded, since new rows would otherwise mix with rows from
// somewhere else. Dipper changes client.yaml as the person and has Dagster read it again. If
// Dagster can't, Dipper puts client.yaml back as it was. Settings are told apart by name here,
// never by source, and one Dipper doesn't know is taken for one that says which data loads.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { reloadAll } from "../loads/reload.ts";
import type { Load } from "../loads/runner.ts";
import { runsAt } from "../loads/cadence.ts";
import { withValues } from "../repo/yaml-edit.ts";
import { strict } from "../strict.ts";
import { readRawTables } from "../warehouse/tables.ts";
import { activeRunReasons } from "./active-runs.ts";
import { checkBlock, clientBlocks, type ClientBlocks } from "../toolkit/client-yaml.ts";
import { presetNamed, readLibrary } from "../toolkit/library.ts";
import { sourceLoads, unchanged } from "../loads/load-owner.ts";
import {
  hasPerTableLoads,
  loadNameForTable,
  placementOf,
  type Placement,
} from "../toolkit/placement.ts";
import type { SettingsChanged } from "./schemas.ts";
import { sourcesOf } from "./setup.ts";
import { datasetOf, onSource, type TablePlace } from "./table-change.ts";

/** Settings with commands of their own. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  schedule: "load.schedule.apply changes when it runs",
  tables: "source.table.add, source.table.set, and source.table.remove change its tables",
  retain_from: "load.history.trim.apply sets it with the trim it belongs to",
};

/** Settings that say how the next load reads, and nothing of which data a table holds. */
const NEXT_LOAD = new Set([
  "billing_project",
  "maximum_bytes_billed",
  "location",
  "warehouse",
  "collect_tax_id",
  "collect_recipient_names",
  "collect_charge_labels",
  "collect_return_labels",
  "approved_metafields",
  "prune_deletes",
  "refresh_stock_reports",
  "header_row",
  "data_start_row",
  "header_aliases",
  "column_range",
  "exclude_columns",
  "required_column",
]);

/** A table's settings that stay as they were when it was added, whatever is loaded. */
const WITH_THE_TABLE = new Set(["spreadsheet_id", "tab_id", "daily_snapshots"]);

type Given = Readonly<Record<string, unknown>>;

interface Changed {
  readonly key: string;
  readonly before?: unknown;
  readonly after?: unknown;
}

/** The mapping whose settings change: a source's block, or one of its tables. */
interface Target {
  readonly placement: Placement;
  readonly path: readonly string[];
  /** How Dipper names it to the person: klaviyo, or orders of bigquery.vendor. */
  readonly label: string;
  readonly table?: string;
  /** The load that shows the change, by name. */
  readonly load: string;
  /** Whether each tab has a schedule of its own, so the connection's reaches only later tabs. */
  readonly ownSchedules?: boolean;
  readonly text: string;
  readonly blocks: ClientBlocks;
  /** The runs that would read the settings while they change. */
  readonly running: Parameters<typeof activeRunReasons>[1];
}

function changesTo({ path, blocks }: Target, given: Given): Changed[] {
  return Object.entries(given).flatMap(([key, value]) => {
    const before = blocks.value([...path, key]);
    const after = value ?? undefined;
    return isDeepStrictEqual(before, after)
      ? []
      : [
          {
            key,
            ...(before === undefined ? {} : { before }),
            ...(after === undefined ? {} : { after }),
          },
        ];
  });
}

/** Refuses an earlier first day, or none, where the days before it were never loaded. */
function mustBeLater({ before, after }: Changed, label: string): void {
  if (
    typeof before === "string" &&
    !(typeof after === "string" && Date.parse(after) > Date.parse(before))
  ) {
    throw new CommandError(
      "invalid_input",
      `${label}'s history starts on ${before}, and only moves later here. load.history.extend moves it earlier where load.history says canExtend, and load.history.start then loads those days. Otherwise source.remove, source.data.remove, and source.add start it over from an earlier day.`,
    );
  }
}

const FirstSchedule = Type.Object({ refresh: Type.String() }, strict);

/** How often a source without a schedule would now run, where the change gives it its first one. */
function firstCadence(
  { placement, label, table }: Target,
  changed: readonly Changed[],
): string | undefined {
  const given = changed.find(({ key }) => key === "schedule");
  if (given === undefined || given.before !== undefined || table !== undefined) {
    return undefined;
  }
  const { after } = given;
  const { cadences } = placement.preset;
  if (cadences.length === 0) {
    throw new CommandError("invalid_input", `${label} runs by hand, with no schedule.`);
  }
  if (!Value.Check(FirstSchedule, after) || !cadences.includes(after.refresh)) {
    throw new CommandError(
      "invalid_input",
      `${label}'s first schedule is { refresh }, with one of ${cadences.join(", ")}.`,
    );
  }
  return after.refresh;
}

/** Refuses the changes no command here makes, and gives the ones that need an empty table. */
function onlyWhileEmpty(target: Target, changed: readonly Changed[]): string[] {
  return changed.flatMap((each) => {
    const { key } = each;
    const [top = key, ...inner] = key.split(".");
    const elsewhere = ELSEWHERE[top];
    if (elsewhere !== undefined) {
      throw new CommandError("invalid_input", `${key} isn't changed here: ${elsewhere}.`);
    }
    if (inner.length > 0) {
      throw new CommandError("invalid_input", `Give the whole of ${top}, not ${key}.`);
    }
    if (target.table !== undefined && WITH_THE_TABLE.has(key)) {
      throw new CommandError(
        "conflict",
        `${key} is chosen when a table is added, and stays. To load ${target.label} another way, add it under a new name with source.table.add, or take it out with source.table.remove, delete its rows with source.table.data.remove, and add it again.`,
      );
    }
    if (key === "history_start") {
      mustBeLater(each, target.label);
      return [];
    }
    return NEXT_LOAD.has(key) ? [] : [key];
  });
}

/** Refuses settings that say which data loads, once the warehouse holds rows loaded without them. */
async function mustHoldNothing(
  context: Context,
  target: Target,
  keys: readonly string[],
): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  const { placement, label, table, blocks } = target;
  const which = `${listed(keys)} ${keys.length === 1 ? "says" : "say"} which data ${label} holds`;
  if (context.cubeDrafts === undefined) {
    throw new CommandError(
      "not_set_up",
      `${which}, so Dipper must first see that nothing is loaded, through a folder Cube reads drafts from. Set DIPPER_DATA_DIR and have Cube mount its cube-drafts folder.`,
    );
  }
  const dataset = await datasetOf(context, target, sourceLoads(placement, blocks).owns);
  const held = (await readRawTables(context, dataset)).filter(
    ({ name }) => table === undefined || name.toLowerCase() === table.toLowerCase(),
  );
  if (held.length > 0) {
    if (keys.includes("load_updated_profiles")) {
      throw new CommandError(
        "conflict",
        `${dataset} already holds data. To restore the original profile choice, use source.remove then source.add with that choice, keeping the data. Only use source.data.remove if you intend to delete the history and start over.`,
      );
    }
    const again =
      table === undefined
        ? "source.remove and source.data.remove take it out with its rows, and source.add adds it again"
        : "source.table.remove and source.table.data.remove take it out with its rows, and source.table.add adds it again";
    throw new CommandError(
      "conflict",
      `${which}, and rows loaded without the change are in ${dataset}. New rows would mix with them. ${again}.`,
    );
  }
}

/** Refuses a change while a run could read some of the old settings and some of the new. */
async function mustBeIdle(context: Context, { label, running }: Target): Promise<void> {
  const reasons = await activeRunReasons(context, running);
  if (reasons.length > 0) {
    throw new CommandError("conflict", `${label} is loading now. ${reasons.join(" ")}`);
  }
}

/** The change's load once Dagster lists it, on the first schedule the change gives, or off it when undone. */
function shownIn(
  { load: name, ownSchedules }: Target,
  cadence: string | undefined,
  loads: readonly Load[],
  undone = false,
): Load | undefined {
  const load = loads.find((each) => each.name === name);
  if (cadence === undefined || ownSchedules === true) {
    return load;
  }
  const refresh = refreshOf(load);
  const runs = refresh !== undefined && runsAt(cadence, refresh.cron);
  return runs === undone ? undefined : load;
}

const refreshOf = (load: Load | undefined) =>
  load?.schedules.find((schedule) => schedule.cadence !== undefined);

function nextOf(
  { load: name, ownSchedules }: Target,
  cadence: string | undefined,
  load: Load | undefined,
): string {
  if (load === undefined) {
    return "Dagster isn't set up here, so it reads the change when it next starts.";
  }
  if (cadence === undefined) {
    return `${name} uses the change from its next run. What it loaded before stays as it is.`;
  }
  if (ownSchedules === true) {
    return "Every listed tab has its own schedule. No current tab changed. Later tabs run on this one unless given their own.";
  }
  return refreshOf(load)?.on === true
    ? "Its schedule is on."
    : "Its schedule is off until someone switches it on.";
}

async function change(context: Context, target: Target, given: Given): Promise<SettingsChanged> {
  const { placement, path, label, text } = target;
  const changed = changesTo(target, given);
  if (changed.length === 0) {
    return { changed, next: `${label} has these settings already.` };
  }
  const cadence = firstCadence(target, changed);
  const others = cadence === undefined ? changed : changed.filter(({ key }) => key !== "schedule");
  const guarded = onlyWhileEmpty(target, others);
  const valued = (which: "before" | "after") =>
    new Map(changed.map((each) => [[...path, each.key].join("."), each[which]]));
  const after = withValues(text, CLIENT_YAML, valued("after"), path.length);
  checkBlock(placement, clientBlocks(after).value(placement.path));
  await mustHoldNothing(context, target, guarded);
  if (others.length > 0) {
    await mustBeIdle(context, target);
  }
  const shows = (now: readonly Load[]) => shownIn(target, cadence, now) !== undefined;
  const keys = listed(changed.map(({ key }) => key));
  const load = await changeLoadConfiguration(
    context,
    (before) => {
      unchanged(before, text);
      return {
        text: after,
        message: `Change ${keys} of ${label}`,
        result: {
          undo: (now) =>
            now === undefined ? now : withValues(now, CLIENT_YAML, valued("before"), path.length),
          message: `Put ${keys} of ${label} back: Dagster couldn't load the change`,
          reload: async (runner) =>
            reloadAll(runner, (now) => shownIn(target, cadence, now, true) !== undefined),
          restored: "Dipper put the settings back in client.yaml.",
        },
      };
    },
    async (runner) => {
      const outcome = await reloadAll(runner, shows);
      const found = outcome.ok ? shownIn(target, cadence, await runner.list()) : undefined;
      return found === undefined
        ? {
            reason: outcome.ok ? `It doesn't list ${target.load} with the change.` : outcome.reason,
          }
        : { result: found };
    },
    `Dagster couldn't load the change to ${label}`,
  );
  const next = nextOf(target, cadence, load);
  return load === undefined ? { changed, next } : { changed, load, next };
}

/** A source that is on, whether or not it lists tables. */
async function sourceTarget(
  context: Context,
  { source, connection }: Omit<TablePlace, "table">,
): Promise<Target> {
  const presets = await readLibrary(sourcesOf(context));
  const placement = placementOf(presetNamed(presets, source), connection);
  const { path, label } = placement;
  const text = await readClientYaml(context);
  const blocks = clientBlocks(text);
  if (text === undefined || !blocks.has(path)) {
    throw new CommandError("not_found", `${label} isn't on. source.add turns it on.`);
  }
  const tables = [...path, "tables"];
  const tabs = hasPerTableLoads(placement) ? blocks.namesUnder(tables) : [];
  const inheriting = tabs.find((tab) => !blocks.has([...tables, tab, "schedule"]));
  const tab = inheriting ?? tabs[0];
  const load = tab === undefined ? placement.loads[0] : loadNameForTable(placement, tab);
  const ownSchedules = tab !== undefined && inheriting === undefined;
  if (load === undefined) {
    throw new CommandError("upstream", `Dipper Connectors' contract names no load for ${label}.`);
  }
  const running = { jobs: sourceLoads(placement, blocks).jobs(presets) };
  return { placement, path, label, load, ownSchedules, text, blocks, running };
}

/** Changes settings of a source, or of one of its connections, that is on. */
export async function changeSource(
  context: Context,
  place: Omit<TablePlace, "table">,
  given: Given,
): Promise<SettingsChanged> {
  const target = await sourceTarget(context, place);
  const { settings } = target.placement.preset;
  const unknown = Object.keys(given).find((key) => !settings.includes(key));
  if (unknown !== undefined) {
    throw new CommandError(
      "invalid_input",
      `${target.label} takes no setting named ${unknown}. It takes ${settings.join(", ")}.`,
    );
  }
  return change(context, target, given);
}

/** Changes settings of one table a source lists. */
export async function changeSourceTable(
  context: Context,
  { table, ...place }: TablePlace,
  given: Given,
): Promise<SettingsChanged> {
  const { placement, tables, blocks, text, load } = await onSource(context, { ...place });
  if (!tables.names.includes(table)) {
    throw new CommandError(
      "not_found",
      `client.yaml lists no table ${table} under ${placement.label}. It lists ${tables.names.join(", ")}.`,
    );
  }
  const own = loadNameForTable(placement, table) ?? load;
  return change(
    context,
    {
      placement,
      path: [...placement.path, "tables", table],
      label: `${table} of ${placement.label}`,
      table,
      load: own,
      text,
      blocks,
      running: { load: own },
    },
    given,
  );
}
