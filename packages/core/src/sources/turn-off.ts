// Turning a source off (concept/connectors.md#turning-a-source-off): its block leaves client.yaml,
// committed as the person, and Dagster loads its code locations again until the source's load is
// gone. Pipelines then drops the source's jobs and schedules and stops building its staging
// tables, and the raw tables it loaded stay in the lake. The same commit deletes the dbt source file
// source.declare wrote for those raw tables, since nothing may read them once the source is off. So
// Dipper refuses while a client model reads those staging tables or raw tables, or a run of the
// source's jobs is queued or running, and puts the block and the file back if Dagster can't load
// the client without them.
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isNode, parseDocument } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { ifMissing } from "../repo/files.ts";
import type { Load } from "../loads/runner.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { reloadEach, reloadUntilGone } from "../loads/reload.ts";
import { declaredRelations } from "../dbt/watched.ts";
import { snapshotReasons } from "../dbt/snapshot-files.ts";
import { projectFiles } from "../marts/dbt.ts";
import { readsOf, withoutComments } from "../marts/feeds.ts";
import { declaredNameOf, sourceFile } from "./dbt-source.ts";
import { blockText, clientBlocks, withoutSource, withSource } from "./client-yaml.ts";
import { connectionsIn, fullyLoaded, ownsLoad, unchanged } from "./load-owner.ts";
import { isJob, readStaging, type Preset } from "./library.ts";
import type { Placement } from "./placement.ts";
import type { RemovedSource } from "./schemas.ts";
import { sourcesOf } from "./setup.ts";

/** What the person reads after the block leaves, besides whether Dagster has caught up. */
const STAYS =
  "The tables it loaded stay in the warehouse until source.data.remove. Its key stays saved until source.key.remove, so source.add can turn it back on.";

/** One of the client's models: what it reads, and whether it turns off with the source. */
interface Model {
  readonly name: string;
  /** The models and tables it reads, by name. */
  readonly reads: readonly string[];
  /** The dbt sources it reads a table of with source(), by the source's name. */
  readonly sources: readonly string[];
  /** Whether its SQL's config sets enabled to the expression Pipelines' staging uses. */
  readonly guarded: boolean;
}

/** A dbt source file source.declare wrote for the raw tables of the source's loads. */
interface Declared {
  readonly file: string;
  /** The dbt source's name: a model reads one of its tables with source('<name>', '<table>'). */
  readonly name: string;
  /** What the file holds, to put it back. */
  readonly text: string;
}

/** The client's models with SQL files. */
export async function readModels(repoDir: string, label: string): Promise<Model[]> {
  const name = label.replaceAll(".", String.raw`\.`);
  const guard = new RegExp(
    String.raw`\benabled\s*=\s*['"]${name}['"]\s+in\s+env_var\(\s*['"]ANALYTICS_ENABLED_SOURCES['"]\s*\)`,
    "u",
  );
  const { files } = await projectFiles(repoDir);
  return Promise.all(
    files
      .filter((file) => file.endsWith(".sql"))
      .map(async (file) => {
        const sql = await readFile(join(repoDir, file), "utf8");
        const { models, sources } = readsOf(sql);
        const reads = [...models, ...sources.map((each) => each.split(".").at(-1) ?? "")];
        return {
          name: basename(file, ".sql"),
          reads,
          sources: sources.map((each) => each.split(".")[0] ?? ""),
          guarded: guard.test(withoutComments(sql)),
        };
      }),
  );
}

/**
 * The models that fail to build once the tables stop building: each that reads one, or reads a
 * model that turns off with them.
 */
function failing(tables: readonly string[], models: readonly Model[]): string[] {
  const off = new Set(tables);
  const broken = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const { name, reads, guarded } of models) {
      if (!off.has(name) && !broken.has(name) && reads.some((each) => off.has(each))) {
        (guarded ? off : broken).add(name);
        grew = true;
      }
    }
  }
  return [...broken].toSorted();
}

/**
 * The client's models that would fail to build once the source's staging tables stop building.
 */
async function stagingReaders(
  context: Context,
  placement: Placement,
  models: readonly Model[],
  clientYaml: string | undefined,
): Promise<string[]> {
  const bySource = (await readStaging(sourcesOf(context)))?.by_source ?? {};
  const { preset, connection } = placement;
  // Pipelines names a staging folder after its source, or after the connection whose tables it
  // shapes, such as goodday for bigquery.goodday. A source's folder can also hold tables that
  // read every connection, such as VeraCore's: they stop building only with the last connection.
  const shared =
    connection === undefined ||
    clientBlocks(clientYaml)
      .namesUnder(["sources", preset.source])
      .every((each) => each === connection);
  const own = connection === undefined ? undefined : bySource[connection];
  const tables = Object.keys(own ?? (shared ? bySource[preset.source] : undefined) ?? {});
  return tables.length === 0 ? [] : failing(tables, models);
}

/** The client's models that read a raw table of a dbt source file the change deletes. */
function rawReaders(declared: readonly Declared[], models: readonly Model[]): string[] {
  const names = new Set(declared.map(({ name }) => name));
  return models
    .filter(({ sources }) => sources.some((each) => names.has(each)))
    .map(({ name }) => name)
    .toSorted();
}

/**
 * The dbt source files source.declare wrote for the datasets the source's loads write, as Dagster
 * names them, that are in the client repo.
 */
async function declaredFor(repoDir: string, loads: readonly Load[]): Promise<Declared[]> {
  const datasets = loads.flatMap(({ dataset }) => (dataset === undefined ? [] : [dataset]));
  const names = [...new Set(datasets.map(declaredNameOf))];
  const found = await Promise.all(
    names.map(async (name) => {
      const file = await sourceFile(repoDir, name);
      const text =
        file === undefined
          ? undefined
          : await readFile(join(repoDir, file), "utf8").catch(ifMissing(undefined));
      return file === undefined || text === undefined ? [] : [{ file, name, text }];
    }),
  );
  return found.flat();
}

/**
 * Whether a job is the source's: a load the contract lists for it, or a job named after it and
 * after no source with a longer name, such as shopify_orders_history, and not
 * shopify_inventory_history_load for shopify_inventory.
 */
export function jobOf(
  placement: Placement,
  presets: readonly Preset[],
  clientYaml: string | undefined,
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
  const owns = ownsLoad(placement, clientYaml);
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

/** The runs of the source's jobs that are queued or running, as the person reads them. */
export async function runsOf(context: Context, owns: (job: string) => boolean): Promise<string[]> {
  if (context.runs === undefined) {
    return [];
  }
  const { runs } = await context.runs.active(context.signal);
  return runs
    .filter(({ job }) => owns(job))
    .map(({ id, job, status }) => `${id} (${job}, ${status})`);
}

/** What still needs the source: what reads its tables, and what is in flight. */
interface Needs {
  readonly presets: readonly Preset[];
  readonly clientYaml: string | undefined;
  readonly declared: readonly Declared[];
}

/** The sentence a refusal says for each kind of model that still reads the source. */
export function modelReasons(
  label: string,
  cleaned: readonly string[],
  raw: readonly string[],
): string[] {
  const reasons: string[] = [];
  if (cleaned.length > 0) {
    const [named, read] = cleaned.length === 1 ? ["model", "reads"] : ["models", "read"];
    reasons.push(
      `The ${named} ${cleaned.join(", ")} ${read} its cleaned tables, which stop building. Change them to read something else, or turn them off with it: give each config(enabled='${label}' in env_var('ANALYTICS_ENABLED_SOURCES').split(',')).`,
    );
  }
  if (raw.length > 0) {
    const [named, read, them] =
      raw.length === 1 ? ["model", "reads", "it"] : ["models", "read", "them"];
    reasons.push(
      `The ${named} ${raw.join(", ")} ${read} its raw tables with source(), and dbt refuses a model whose source is gone. dbt.remove takes ${them} out first, after anything that reads ${them}.`,
    );
  }
  return reasons;
}

/** Refuses while anything still needs the source, naming each. */
async function mustBeUnused(
  context: Context,
  placement: Placement,
  { presets, clientYaml, declared }: Needs,
): Promise<void> {
  const { label } = placement;
  const [models, runs, snapshots] = await Promise.all([
    readModels(context.repoDir, label),
    runsOf(context, jobOf(placement, presets, clientYaml)),
    snapshotReasons(context.repoDir, declared.flatMap(declaredRelations)),
  ]);
  const reasons = modelReasons(
    label,
    await stagingReaders(context, placement, models, clientYaml),
    rawReaders(declared, models),
  );
  reasons.push(...snapshots);
  if (runs.length > 0) {
    reasons.push(
      `Runs of its jobs are queued or running: ${runs.join(", ")}. run.cancel stops them, or they end by themselves.`,
    );
  }
  if (reasons.length > 0) {
    throw new CommandError("conflict", `${label} stays on. ${reasons.join(" ")}`);
  }
}

/** The block's value in client.yaml, to put it back. */
export function blockIn(text: string | undefined, path: readonly string[]): unknown {
  const node: unknown = parseDocument(text ?? "").getIn(path, true);
  return isNode(node) ? node.toJSON() : node;
}

/** How to tell the source's load among Dagster's loads. */
export type Find = (loads: readonly Load[]) => Load | undefined;

/** What leaves the client repo in one commit: a block of client.yaml, and files beside it. */
export interface Leaving {
  readonly path: readonly string[];
  readonly label: string;
  /** The commit's one line. */
  readonly message: string;
  /** The block's value, to put it back. */
  readonly block: unknown;
  /** Each file the same commit deletes, with what it holds, to put it back. */
  readonly files: readonly { readonly file: string; readonly text: string }[];
  /** What the person reads when Dipper puts it all back. */
  readonly restored: string;
  readonly checked?: string;
}

/**
 * Commits the block's removal with the deletion of the files, and has Dagster load the client
 * without them. If Dagster can't, Dipper puts the block and the files back and has Dagster load
 * them again. Undefined where Dagster isn't set up.
 */
export async function turnOff(
  context: Context,
  { path, label, message, block, files, restored, checked }: Leaving,
  find: Find,
  restoredLoads: Find = find,
): Promise<true | undefined> {
  return changeLoadConfiguration(
    context,
    (before) => ({
      text: clientBlocks(unchanged(before, checked ?? before)).has(path)
        ? withoutSource(before, path)
        : before,
      message,
      also: files.map(({ file }) => ({ file, text: undefined })),
      result: {
        undo: (now) => withSource(now, path, block),
        message: `Put ${label} back: Dagster couldn't load the client without it`,
        reload: async (runner) =>
          reloadEach(
            runner,
            {
              locations: await runner.locations(context.signal),
              settled: (now) => restoredLoads(now) !== undefined,
            },
            context.signal,
          ),
        restored,
        also: files.map(({ file, text }) => ({ file, text })),
      },
    }),
    async (runner) => {
      const gone = await reloadUntilGone(runner, find, context.signal);
      return gone.ok ? { result: true as const } : { reason: gone.reason };
    },
    `Dagster couldn't load the client without ${label}`,
  );
}

/** What the person reads about the dbt source files that went with the block. */
const deletedText = (declared: readonly Declared[]): string =>
  declared.length === 0
    ? ""
    : ` Dipper deleted the dbt source file for its raw tables, ${declared.map(({ file }) => file).join(", ")}, since nothing may read them once it's off.`;

/**
 * Takes the source's block out of client.yaml, with the dbt source file source.declare wrote for
 * its raw tables, and has Dagster load the client without it. If Dagster can't, Dipper puts both
 * back and has Dagster load them again.
 */
export async function removeSource(
  context: Context,
  placement: Placement,
  presets: readonly Preset[],
): Promise<RemovedSource> {
  const { path, label } = placement;
  const clientYaml = await readClientYaml(context);
  if (!clientBlocks(clientYaml).has(path)) {
    throw new CommandError("not_found", `${label} isn't on: client.yaml has no ${path.join(".")}.`);
  }
  const listed = context.loads === undefined ? [] : await context.loads.list(context.signal);
  const owns = ownsLoad(placement, clientYaml);
  const own = listed.filter((each) => owns(each.name));
  const declared = await declaredFor(context.repoDir, own);
  await mustBeUnused(context, placement, { presets, clientYaml, declared });
  const find: Find = (loads) => loads.find((each) => owns(each.name));
  const block = blockIn(clientYaml, path);
  const restored =
    declared.length === 0
      ? "Dipper put the block back in client.yaml."
      : "Dipper put the block back in client.yaml, and its dbt source file with it.";
  const change = {
    ...(clientYaml === undefined ? {} : { checked: clientYaml }),
    path,
    label,
    message: `Turn off ${label}`,
    block,
    files: declared,
    restored,
  };
  const reloaded = await turnOff(context, change, find, fullyLoaded(placement, clientYaml));
  const base = {
    source: placement.preset.source,
    ...(placement.connection === undefined ? {} : { connection: placement.connection }),
    removed: blockText(path, block),
    ...(declared.length === 0 ? {} : { deleted: declared.map(({ file }) => file) }),
  };
  const stays = `${deletedText(declared)} ${STAYS}`.trim();
  if (reloaded === undefined) {
    return {
      ...base,
      next: `Dagster isn't set up here, so it drops the load when it next starts. ${stays}`,
    };
  }
  const leaving = find(listed);
  const next = `Its load and schedule are gone from Dagster, and dbt stops building its cleaned tables. ${stays}`;
  return { ...base, ...(leaving === undefined ? {} : { load: leaving }), next };
}
