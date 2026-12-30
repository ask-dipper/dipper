// What is set to refresh each raw table and model: its load's schedules, or the build after loads.
// A model with a rule in client.yaml waits for what the rule names instead. It says what is
// configured. What has run is in lineage.builds.
import { startsLoad, type Load } from "../loads/runner.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import type { RefreshRule } from "./refresh-schema.ts";
import { isAutomatic, ruleWords } from "./refresh-words.ts";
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
type Rules = ReadonlyMap<string, RefreshRule>;

/** A rule holds a model back from automatic builds, so it needs those on. */
function heldBy(
  refresh: LineageRefresh,
  rule: RefreshRule | undefined,
  loads: Loads,
): LineageRefresh {
  return rule === undefined || isAutomatic(rule) || refresh.rule !== "automatic"
    ? refresh
    : {
        rule: "own_rule",
        on: refresh.on,
        when: [ruleWords(rule, (name) => loads.get(name)?.title ?? name)],
      };
}

/** Another job than dbt_build may build a model, on a Dagster that isn't Dipper Connectors'. */
function modelRefreshOf(
  { dagster, name }: LineageNode,
  loads: Loads,
  rules: Rules,
): LineageRefresh | undefined {
  const job = dagster?.job ?? DBT_BUILD_JOB;
  const load = loads.get(job);
  if (load === undefined) {
    return undefined;
  }
  return job === DBT_BUILD_JOB
    ? heldBy(buildRefreshOf(load), rules.get(name), loads)
    : scheduleOf(load);
}

function refreshOf(node: LineageNode, loads: Loads, rules: Rules): LineageRefresh | undefined {
  if (node.id.startsWith("model:")) {
    return modelRefreshOf(node, loads, rules);
  }
  const load = node.layer === "raw" ? loads.get(node.load ?? "") : undefined;
  return load === undefined ? undefined : scheduleOf(load);
}

/** Marks each node with what refreshes it. A cube and what reads it are computed when read. */
export function markRefresh(
  nodes: Map<string, LineageNode>,
  loads: Loads | undefined,
  rules: Rules = new Map(),
): void {
  if (loads === undefined) {
    return;
  }
  for (const node of nodes.values()) {
    const refresh = refreshOf(node, loads, rules);
    if (refresh !== undefined) {
      nodes.set(node.id, { ...node, refresh });
    }
  }
}
