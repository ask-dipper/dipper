// Dagster separates connection and table names with an underscore, which is also legal inside
// either name. Only a configured pair identifies a per-table job; a prefix is not an owner.
import type { FindLoad } from "../loads/reload.ts";
import { CommandError } from "../errors.ts";
import { clientBlocks } from "./client-yaml.ts";
import { CONNECTION, isJob, TABLE, type Preset } from "./library.ts";
import { hasPerTableLoads, type Placement } from "./placement.ts";

function configuredJobs(preset: Preset, text: string | undefined) {
  const blocks = clientBlocks(text);
  const path = ["sources", preset.source];
  const jobs = new Map<string, string[]>();
  const templates = preset.loads.filter((job) => job.includes(TABLE));
  for (const connection of blocks.namesUnder(path)) {
    const tables = blocks.namesUnder([...path, connection, "tables"]);
    for (const table of tables) {
      for (const template of templates) {
        const job = template.replaceAll(CONNECTION, connection).replaceAll(TABLE, table);
        jobs.set(job, [...(jobs.get(job) ?? []), connection]);
      }
    }
  }
  return jobs;
}

function unique(job: string, owners: readonly string[]): string | undefined {
  if (owners.length > 1) {
    throw new CommandError(
      "conflict",
      `The configured tables of ${owners.join(" and ")} both name the job ${job}. Choose distinct job names before changing either connection.`,
    );
  }
  return owners[0];
}

export type ConnectionOfLoad = (preset: Preset, job: string) => string | undefined;

/** Resolve any number of jobs against one reading of client.yaml. Only a requested job can conflict. */
export function connectionsIn(text: string | undefined): ConnectionOfLoad {
  const byPreset = new Map<Preset, Map<string, string[]>>();
  return (preset, job) => {
    const template = preset.loads.find((pattern) => isJob(pattern, job));
    if (template?.includes(CONNECTION) !== true) {
      return undefined;
    }
    if (template.includes(TABLE)) {
      const jobs = byPreset.get(preset) ?? configuredJobs(preset, text);
      byPreset.set(preset, jobs);
      return unique(job, jobs.get(job) ?? []);
    }
    const [before = "", after = ""] = template.split(CONNECTION);
    return job.slice(before.length, job.length - after.length);
  };
}

function tabNames(placement: Placement, text: string | undefined): Set<string> {
  const names = new Set<string>();
  for (const [job, owners] of configuredJobs(placement.preset, text)) {
    if (placement.connection !== undefined && owners.includes(placement.connection)) {
      unique(job, owners);
      names.add(job);
    }
  }
  return names;
}

interface SourceLoads {
  readonly owns: (job: string) => boolean;
  readonly find: FindLoad;
  readonly complete: FindLoad;
  /** Include related jobs such as history when checking for active runs. */
  readonly jobs: (presets: readonly Preset[]) => (job: string) => boolean;
}

/** Capture one set of configured loads for the change, its reload and any rollback. */
export function sourceLoads(placement: Placement, text: string | undefined): SourceLoads {
  const perTab = hasPerTableLoads(placement);
  const names = perTab ? tabNames(placement, text) : new Set(placement.loads);
  const owns = (job: string) => names.has(job);
  const find: FindLoad = (listed) => listed.find((load) => owns(load.name));
  // Any matching load keeps a removal pending. Restoration needs every configured tab.
  const complete: FindLoad = (listed) => {
    if (!perTab) {
      return find(listed);
    }
    const owned = listed.filter((load) => owns(load.name));
    return new Set(owned.map((load) => load.name)).size === names.size ? owned[0] : undefined;
  };
  const jobs = (presets: readonly Preset[]) => jobOf(placement, presets, text, owns);
  return { owns, find, complete, jobs };
}

/**
 * Whether a job is the source's: a load the contract lists for it, or a job named after it and
 * after no source with a longer name, such as shopify_orders_history, and not
 * shopify_inventory_history_load for shopify_inventory.
 */
function jobOf(
  placement: Placement,
  presets: readonly Preset[],
  clientYaml: string | undefined,
  owns: (job: string) => boolean,
): (job: string) => boolean {
  const blocks = clientBlocks(clientYaml);
  const prefix = (...parts: string[]) => `${parts.join("_")}_`;
  const { preset, connection } = placement;
  const own = connection === undefined ? prefix(preset.source) : prefix(preset.source, connection);
  const others = presets.flatMap(({ source, connections }) =>
    connections
      ? blocks.namesUnder(["sources", source]).map((each) => prefix(source, each))
      : [prefix(source)],
  );
  const on = blocks.has(placement.path);
  const connectionOf = connectionsIn(clientYaml);
  const attributed = (job: string) =>
    preset.loads.some((template) => isJob(template, job)) &&
    (on || connectionOf(preset, job) !== undefined);
  return (job: string) =>
    owns(job) ||
    (!attributed(job) &&
      job.startsWith(own) &&
      !others.some((other) => other.length > own.length && job.startsWith(other)));
}

export function unchanged(
  before: string | undefined,
  checked: string | undefined,
): string | undefined {
  if (before !== checked) {
    throw new CommandError(
      "conflict",
      "client.yaml changed while Dipper checked the source. Read the new settings and try again.",
    );
  }
  return before;
}
