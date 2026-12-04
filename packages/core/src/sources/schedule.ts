// A first schedule for a source that is on without one (concept/data-stack.md#a-loads-first-schedule):
// Dipper adds the schedule block under the source in client.yaml, committed as the person, and
// Dagster loads the code location again until the schedule shows. A schedule Dagster can't load is
// taken out again, so the other loads keep running.
import { isMap, isScalar, parseDocument } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { scheduleObservation } from "./schedule-observation.ts";
import { namesUnder } from "./client-yaml.ts";
import { ownsLoad, unchanged } from "./load-owner.ts";
import { blockText, quoted } from "./client-yaml.ts";
import { hasPerTableLoads, loadNameForTable, type Placement } from "./placement.ts";
import type { AddedSchedule } from "./schemas.ts";

/** A schedule block as client.yaml holds it. */
export type ScheduleBlock = Readonly<Record<string, string>>;

function parsed(text: string | undefined) {
  if (text === undefined) {
    throw new CommandError("not_found", "The client repo has no client.yaml.");
  }
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new CommandError("invalid_input", "client.yaml in the client repo doesn't parse.");
  }
  return doc;
}

/** The source's block as plain data: undefined when it is off, null when it is on with no settings. */
export function sourceBlock(text: string | undefined, path: readonly string[]): unknown {
  const doc = parsed(text);
  const parent: unknown = doc.getIn(path.slice(0, -1), true);
  if (!isMap(parent) || !parent.has(path.at(-1))) {
    return undefined;
  }
  const node: unknown = doc.getIn(path, true);
  return isMap(node) ? node.toJSON() : null;
}

/** client.yaml with the schedule added under the source, and the rest as it was. */
function withSchedule(
  text: string | undefined,
  path: readonly string[],
  schedule: ScheduleBlock,
): string {
  const doc = parsed(text);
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
  const path = [...placement.path, "tables"];
  return namesUnder(text, path)
    .filter((table) => !namesUnder(text, [...path, table]).includes("schedule"))
    .flatMap((table) => loadNameForTable(placement, table) ?? []);
}

async function observe(
  context: Context,
  placement: Placement,
  checked: string | undefined,
  cadence: string,
) {
  const owns = ownsLoad(placement, checked);
  const listed = (await context.loads?.list(context.signal)) ?? [];
  const own = listed.find((load) => owns(load.name));
  if (context.loads !== undefined && own === undefined) {
    throw new CommandError("not_found", `Dagster lists no load for ${placement.label}.`);
  }
  const tabs = inheriting(checked, placement);
  const targets = tabs ?? (own === undefined ? [] : [own.name]);
  return {
    location: own?.location,
    future: tabs?.length === 0,
    ...scheduleObservation(listed, targets, cadence),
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
  schedule: ScheduleBlock,
  checked: string | undefined,
): Promise<AddedSchedule> {
  const { path, label } = placement;
  const { location, matches, scheduled, future } = await observe(
    context,
    placement,
    checked,
    String(schedule["refresh"]),
  );
  const load = await changeLoadConfiguration(
    context,
    (before) => ({
      text: withSchedule(unchanged(before, checked), path, schedule),
      message: `Give ${label} a schedule, ${String(schedule["refresh"]).replaceAll("_", " ")}`,
      result: {
        undo: (now) => withoutSchedule(now, path),
        message: `Take ${label}'s schedule back out: Dagster couldn't load it`,
        restored: "Dipper removed the new schedule.",
        reload: async (active) =>
          active.reload(
            { location: location ?? "", settled: (now) => matches(now, false) },
            context.signal,
          ),
      },
    }),
    async (active) => {
      const outcome = await active.reload(
        { location: location ?? "", settled: (now) => matches(now, true) },
        context.signal,
      );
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
