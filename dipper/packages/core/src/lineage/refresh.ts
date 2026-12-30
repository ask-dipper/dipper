// What is set to refresh each raw table and model: its load's schedules, or the build after loads.
// It says what is configured. What has run is in lineage.builds.
import { startsLoad, type Load } from "../loads/runner.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import type { LineageNode, LineageRefresh } from "./schema.ts";

function scheduleOf({ schedules }: Load): LineageRefresh {
  if (schedules.length === 0) {
    return { rule: "by_hand", on: false, when: [] };
  }
  const on = schedules.filter((schedule) => startsLoad(schedule, schedules));
  const shown = on.length === 0 ? schedules : on;
  return {
    rule: "schedule",
    on: on.length > 0,
    when: [...new Set(shown.map(({ when }) => when))],
  };
}

/** One build covers the whole dbt project, so what starts it holds for each model. */
function buildRefreshOf({ sensors = [] }: Load): LineageRefresh {
  return sensors.length === 0
    ? { rule: "by_hand", on: false, when: [] }
    : { rule: "automatic", on: sensors.some(({ on }) => on), when: [] };
}

type Loads = ReadonlyMap<string, Load>;

/** Another job than dbt_build may build a model, on a Dagster that isn't Dipper Connectors'. */
function modelRefreshOf({ dagster }: LineageNode, loads: Loads): LineageRefresh | undefined {
  const job = dagster?.job ?? DBT_BUILD_JOB;
  const load = loads.get(job);
  if (load === undefined) {
    return undefined;
  }
  return job === DBT_BUILD_JOB ? buildRefreshOf(load) : scheduleOf(load);
}

function refreshOf(node: LineageNode, loads: Loads): LineageRefresh | undefined {
  if (node.id.startsWith("model:")) {
    return modelRefreshOf(node, loads);
  }
  const load = node.layer === "raw" ? loads.get(node.load ?? "") : undefined;
  return load === undefined ? undefined : scheduleOf(load);
}

/** Marks each node with what refreshes it. A cube and what reads it are computed when read. */
export function markRefresh(nodes: Map<string, LineageNode>, loads: Loads | undefined): void {
  if (loads === undefined) {
    return;
  }
  for (const node of nodes.values()) {
    const refresh = refreshOf(node, loads);
    if (refresh !== undefined) {
      nodes.set(node.id, { ...node, refresh });
    }
  }
}
