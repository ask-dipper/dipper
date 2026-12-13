// A first schedule for a source that is on without one (concept/data-stack.md#a-loads-first-schedule):
// Dipper adds the schedule block under the source in client.yaml, committed as the person, and
// Dagster loads the code location again until the schedule shows. A schedule Dagster can't load is
// taken out again, so the other loads keep running.
import Type from "typebox";
import { Value } from "typebox/value";
import { type Document, isMap, isScalar, parseDocument } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { scheduleObservation } from "./schedule-observation.ts";
import { sourceLoads, unchanged } from "./load-owner.ts";
import {
  blockText,
  checkBlock,
  clientBlocks,
  parseClientYaml,
  quoted,
  scheduleBlock,
  type ScheduleBlock,
  sourceBlock,
} from "./client-yaml.ts";
import { hasPerTableLoads, loadNameForTable, type Placement } from "./placement.ts";
import type { AddedSchedule } from "./schemas.ts";

interface FirstSchedule {
  readonly cadence: string;
  readonly start?: string | undefined;
}

/** Check the whole resulting block against the contract before asking Dagster about loads. */
async function prepareSchedule(context: Context, placement: Placement, input: FirstSchedule) {
  const { preset, label } = placement;
  if (!preset.settings.includes("schedule") || preset.cadences.length === 0) {
    throw new CommandError("invalid_input", `${label} runs by hand, with no schedule.`);
  }
  if (!preset.cadences.includes(input.cadence)) {
    throw new CommandError(
      "invalid_input",
      `${label} can't run ${input.cadence}. Its schedule takes ${preset.cadences.join(", ")}.`,
    );
  }
  const checked = await readClientYaml(context);
  const doc = parseClientYaml(checked);
  const block = sourceBlock(doc, placement.path);
  if (block === undefined) {
    throw new CommandError(
      "not_found",
      `client.yaml doesn't turn ${label} on: source.add turns it on with its schedule.`,
    );
  }
  const settings = Type.Record(Type.String(), Type.Unknown());
  const before = Value.Check(settings, block) ? block : {};
  if ("schedule" in before) {
    throw new CommandError(
      "conflict",
      `${label} has a schedule already: load.cadence.set changes how often it runs.`,
    );
  }
  const schedule = scheduleBlock(preset, input.cadence, input.start, context.now);
  checkBlock(placement, { ...before, schedule });
  return { checked, doc, schedule };
}

/** Add the schedule to the checked document, keeping the rest as it was. */
function withSchedule(doc: Document, path: readonly string[], schedule: ScheduleBlock): string {
  const node: unknown = doc.getIn(path, true);
  if (isMap(node)) {
    node.set("schedule", quoted(doc, schedule));
  } else if (isScalar(node) && node.value === null) {
    // `klaviyo:` with nothing under it: the schedule becomes its first setting.
    doc.setIn(path, quoted(doc, { schedule }));
  } else {
    throw new CommandError("not_found", `client.yaml doesn't turn ${path.slice(1).join(".")} on.`);
  }
  return doc.toString();
}

/** client.yaml without the source's schedule, to put back one Dagster couldn't load. */
function withoutSchedule(text: string | undefined, path: readonly string[]): string | undefined {
  if (text === undefined) {
    return text;
  }
  const doc = parseDocument(text);
  doc.deleteIn([...path, "schedule"]);
  return doc.toString();
}

/** Only an inheriting tab can confirm a connection-wide change. */
function inheriting(text: string | undefined, placement: Placement): string[] | undefined {
  if (!hasPerTableLoads(placement)) {
    return undefined;
  }
  const blocks = clientBlocks(text);
  const path = [...placement.path, "tables"];
  return blocks
    .namesUnder(path)
    .filter((table) => !blocks.namesUnder([...path, table]).includes("schedule"))
    .flatMap((table) => loadNameForTable(placement, table) ?? []);
}

async function observe(
  context: Context,
  placement: Placement,
  checked: string | undefined,
  cadence: string,
) {
  const loads = sourceLoads(placement, checked);
  const listed = (await context.loads?.list(context.signal)) ?? [];
  const own = loads.find(listed);
  if (context.loads !== undefined && own === undefined) {
    throw new CommandError("not_found", `Dagster lists no load for ${placement.label}.`);
  }
  const tabs = inheriting(checked, placement);
  const targets = tabs ?? (own === undefined ? [] : [own.name]);
  const { matches, scheduled } = scheduleObservation(listed, targets, cadence);
  return {
    matches,
    scheduled,
    future: tabs?.length === 0,
    reload: async (runner: LoadRunner, applied: boolean) =>
      runner.reload(
        { location: own?.location ?? "", settled: (now) => matches(now, applied) },
        context.signal,
      ),
  };
}

const nextSchedule = (connected: boolean, future: boolean): string => {
  if (!connected) {
    return "Dagster isn't set up here, so it loads the change when it next starts.";
  }
  return future
    ? "Every listed tab has its own schedule. No current tab changed; future tabs inherit this default unless given their own."
    : "Its schedule is off: load.schedule switches it on.";
};

export async function addSchedule(
  context: Context,
  placement: Placement,
  input: FirstSchedule,
): Promise<AddedSchedule> {
  const { path, label } = placement;
  const { checked, doc, schedule } = await prepareSchedule(context, placement, input);
  const { reload, matches, scheduled, future } = await observe(
    context,
    placement,
    checked,
    schedule.refresh,
  );
  const load = await changeLoadConfiguration(
    context,
    (before) => {
      unchanged(before, checked);
      return {
        text: withSchedule(doc, path, schedule),
        message: `Give ${label} a schedule, ${schedule.refresh.replaceAll("_", " ")}`,
        result: {
          undo: (now) => withoutSchedule(now, path),
          message: `Take ${label}'s schedule back out: Dagster couldn't load it`,
          restored: "Dipper removed the new schedule.",
          reload: async (active) => reload(active, false),
        },
      };
    },
    async (active) => {
      const outcome = await reload(active, true);
      if (!outcome.ok) {
        return { reason: outcome.reason };
      }
      const listed = await active.list(context.signal);
      if (!matches(listed, true)) {
        return { reason: `Dagster didn't list the expected schedule for ${label}.` };
      }
      return {
        result: scheduled(listed),
      };
    },
    `Dagster couldn't load ${label}'s schedule`,
  );
  const base = {
    source: placement.preset.source,
    ...(placement.connection === undefined ? {} : { connection: placement.connection }),
    wrote: blockText([...path, "schedule"], schedule),
  };
  return {
    ...base,
    ...(load === undefined ? {} : { load }),
    next: nextSchedule(context.loads !== undefined, future),
  };
}
