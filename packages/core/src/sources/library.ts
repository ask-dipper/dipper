// Pipelines' standard library of sources, read from the contract.json of the toolkit the client
// pins (concept/connectors.md#the-standard-library): which sources client.yaml may turn on, the
// settings each takes there, its settings file, and the form a person fills that file in with.
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import type { PipelineJobs } from "../loads/listable.ts";
import { JOB_ROLE_TAG } from "../loads/pipelines-jobs.ts";
import { ifMissing } from "../repo/files.ts";
import { requireEncryption } from "./encrypt.ts";
import { KeyField } from "./schemas.ts";

const Form = Type.Object({
  hosts: Type.Array(Type.String()),
  fields: Type.Array(KeyField),
});

/** A JSON Schema, as Pipelines publishes one. */
const Schema = Type.Record(Type.String(), Type.Unknown());

/** One column of a table Pipelines publishes. */
const StagingColumn = Type.Object({ name: Type.String(), type: Type.String() });

/** The staging tables Pipelines builds from each source's loads, with every column. */
const Staging = Type.Object({
  schema: Type.String(),
  by_source: Type.Record(Type.String(), Type.Record(Type.String(), Type.Array(StagingColumn))),
});
export type Staging = Static<typeof Staging>;

/** The parts of contract.json Dipper reads. Pipelines may add more. */
const Contract = Type.Object({
  staging: Type.Optional(Staging),
  bigquery_estimate: Type.Optional(Type.Unknown()),
  ducklake_relocation: Type.Optional(Type.Unknown()),
  client_yaml: Type.Object({
    cadences: Type.Array(Type.String()),
    lanes: Type.Record(Type.String(), Type.String()),
    connectors: Type.Optional(Type.Record(Type.String(), Type.String())),
    settings: Type.Record(Type.String(), Type.Array(Type.String())),
    blocks: Type.Optional(Type.Record(Type.String(), Schema)),
  }),
  startable_jobs: Type.Object({
    role_tag: Type.Optional(Type.Literal(JOB_ROLE_TAG)),
    by_source: Type.Record(Type.String(), Type.Record(Type.String(), Type.Unknown())),
  }),
  drop_jobs: Type.Optional(
    Type.Object({
      jobs: Type.Record(
        Type.String(),
        Type.Object({
          warnings: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String()))),
          sources: Type.Optional(
            Type.Union([Type.Array(Type.String()), Type.Record(Type.String(), Type.String())]),
          ),
        }),
      ),
    }),
  ),
  secrets_folder: Type.Object({
    encryption: Type.Optional(Type.Unknown()),
    files: Type.Record(Type.String(), Type.String()),
    forms: Type.Optional(Type.Record(Type.String(), Form)),
  }),
  client_pipes: Type.Optional(
    Type.Object({
      python: Type.Optional(Type.Object({ imports: Type.Array(Type.String()) })),
    }),
  ),
});

type Contract = Static<typeof Contract>;

/** A source in the library. */
export interface Preset {
  readonly source: string;
  /**
   * Its settings file, such as klaviyo.json, which other sources may share. A source with named
   * connections, such as BigQuery, has one file per connection: bigquery_<connection>.json.
   */
  readonly file: string;
  /** Whether client.yaml lists it by connection name, as sources.bigquery.<connection>. */
  readonly connections: boolean;
  /** The cadences its schedule may take, fastest first. Empty for a source that runs by hand. */
  readonly cadences: readonly string[];
  /** What client.yaml may set for it, such as schedule and history_start. */
  readonly settings: readonly string[];
  /** What client.yaml may set in its schedule block, such as start and refresh. */
  readonly schedule: readonly string[];
  /** The loads Dagster lists once it is on, by job name, with <connection> for a named one. */
  readonly loads: readonly string[];
  /** Its settings file's form, or undefined for a file an operator writes by hand. */
  readonly form?: Static<typeof Form>;
  /** The JSON Schema of its block in client.yaml, where the contract has one. */
  readonly block?: Static<typeof Schema>;
  /**
   * The connector it belongs to, the outside tool it loads from, such as shopify for every Shopify
   * source. Undefined where the contract names none.
   */
  readonly connector?: string;
}

/** What the contract writes in place of a connection's name. */
export const CONNECTION = "<connection>";

/** What the contract writes in place of a table's name, for per-table load jobs. */
export const TABLE = "<table>";

/** Where Dipper finds the library and the folder of settings files. */
export interface SourceSetup {
  /** The contract.json of the toolkit version the client pins. */
  readonly contract: string;
  /** Pipelines' settings folder, as this machine sees it. */
  readonly settingsDir: string;
  /** The pinned toolkit advertises the full estimate job when Dipper starts. */
  readonly estimates?: boolean;
  /** Pipelines advertises its two confirmed lake preparation jobs. */
  readonly lakeMoves?: boolean;
}

/** The fastest cadence of each lane that isn't named after its cadence. */
const FASTEST: Readonly<Record<string, string>> = {
  sub_hourly: "every_5_minutes",
  quarter_hourly: "every_15_minutes",
};

/**
 * The cadences a lane allows, fastest first: from the lane's fastest cadence. A lane Dipper
 * doesn't know allows none, so it never offers a cadence Pipelines would reject.
 */
function allowed(cadences: readonly string[], lane: string | undefined): string[] {
  if (lane === undefined) {
    return [];
  }
  const from = cadences.indexOf(FASTEST[lane] ?? lane);
  return from < 0 ? [] : cadences.slice(from);
}

/** The presets a parsed contract lists, by name. */
function presetsOf(contract: Contract): Preset[] {
  const { cadences, lanes, settings, blocks = {}, connectors = {} } = contract.client_yaml;
  const { files, forms = {} } = contract.secrets_folder;
  return (settings["sources"] ?? []).flatMap((source) => {
    const file = files[source];
    if (file === undefined) {
      return [];
    }
    const connections = file.includes(CONNECTION);
    if (file.includes("<") && !connections) {
      // A file named by something Dipper doesn't know how to fill in.
      return [];
    }
    const path = connections ? `sources.${source}.${CONNECTION}` : `sources.${source}`;
    return [
      {
        source,
        file,
        connections,
        cadences: allowed(cadences, lanes[source]),
        loads: Object.keys(contract.startable_jobs.by_source[source] ?? {}),
        settings: settings[path] ?? [],
        schedule: settings[`${path}.schedule`] ?? [],
        ...extras(forms[file], blocks[path], connectors[source]),
      },
    ];
  });
}

/** A preset's parts the contract may leave out, where it has them. */
function extras(
  form: Preset["form"],
  block: Preset["block"],
  connector: Preset["connector"],
): Pick<Preset, "form" | "block" | "connector"> {
  return {
    ...(form === undefined ? {} : { form }),
    ...(block === undefined ? {} : { block }),
    ...(connector === undefined ? {} : { connector }),
  };
}

/** The parts of the contract Dipper reads, or why it can't. */
async function readContract(setup: SourceSetup): Promise<Contract> {
  const text = await readFile(setup.contract, "utf8").catch(ifMissing(undefined));
  if (text === undefined) {
    throw new CommandError("not_set_up", `There is no Pipelines contract at ${setup.contract}.`);
  }
  return parseContract(text);
}

function parseContract(text: string): Contract {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new CommandError("upstream", "Pipelines' contract.json isn't JSON.");
    }
    throw error;
  }
  if (!Value.Check(Contract, value)) {
    throw new CommandError("upstream", "Pipelines' contract.json lacks the sources Dipper reads.");
  }
  return value;
}

const EstimateInput = Type.Object({ type: Type.Literal("String"), required: Type.Literal(true) });
const EstimateJob = Type.Object({
  name: Type.Literal("bigquery_estimate"),
  tag: Type.Object({ "analytics/startable": Type.Literal("true") }),
  settings: Type.Object({
    estimate: Type.Object({
      connection: EstimateInput,
      table: EstimateInput,
      start: EstimateInput,
      end: EstimateInput,
    }),
  }),
  metadata: Type.Array(Type.String()),
  estimate: Type.Array(Type.String()),
  scan: Type.Array(Type.String()),
});

const Relocation = Type.Object({
  move_job: Type.Literal("lake_move"),
  rollback_job: Type.Literal("lake_rollback"),
  confirmation_setting: Type.Literal("confirm"),
  bucket_env: Type.Literal("DUCKLAKE_MOVE_BUCKET"),
  host_command: Type.Literal("lake-cutover"),
});

export async function canMoveLake(setup: SourceSetup): Promise<boolean> {
  return Value.Check(Relocation, (await readContract(setup)).ducklake_relocation);
}

/** Read once at startup for the synchronous catalog. An unavailable toolkit
 * must not prevent Dipper starting. Dispatch checks the current file again. */
export function toolkitFeatures(
  path: string,
): Required<Pick<SourceSetup, "estimates" | "lakeMoves">> {
  try {
    const contract = parseContract(readFileSync(path, "utf8"));
    return {
      estimates: supportsEstimates(contract),
      lakeMoves: Value.Check(Relocation, contract.ducklake_relocation),
    };
  } catch {
    return { estimates: false, lakeMoves: false };
  }
}

export async function canEstimate(setup: SourceSetup): Promise<boolean> {
  return supportsEstimates(await readContract(setup));
}

function supportsEstimates({ bigquery_estimate: capability }: Contract): boolean {
  return (
    Value.Check(EstimateJob, capability) &&
    capability.metadata.includes("estimate") &&
    ["connection", "table", "read", "start", "end", "time_zone", "data", "keys"].every((name) =>
      capability.estimate.includes(name),
    ) &&
    ["bytes", "accuracy"].every((name) => capability.scan.includes(name))
  );
}

/** Only older contracts need source job templates to identify untagged loads. */
export async function pipelineJobs(setup: SourceSetup): Promise<PipelineJobs> {
  const { drop_jobs, startable_jobs } = await readContract(setup);
  const drops = new Set(Object.keys(drop_jobs?.jobs ?? {}));
  if (startable_jobs.role_tag !== undefined) {
    return { drops, rolesRequired: true };
  }
  const templates = Object.values(startable_jobs.by_source).flatMap((jobs) => Object.keys(jobs));
  return {
    drops,
    rolesRequired: false,
    isSource: (name) => templates.some((template) => isJob(template, name)),
  };
}

/** Read the connector names and the field declarations from the same installed revision. */
export async function installedSources(
  setup: SourceSetup,
): Promise<{ presets: Preset[]; staging: Staging | undefined }> {
  const contract = await readContract(setup);
  return { presets: presetsOf(contract), staging: contract.staging };
}

/** The library's presets, from the contract file. */
export async function readLibrary(
  setup: SourceSetup,
  options?: { forKeyWrite: boolean },
): Promise<Preset[]> {
  const contract = await readContract(setup);
  if (options?.forKeyWrite === true) {
    requireEncryption(contract.secrets_folder.encryption);
  }
  return presetsOf(contract);
}

/** Pipelines' rules for a pipe's Python: the modules its code may import. */
export interface PipeCodeRules {
  readonly imports: readonly string[];
}

/** A supported trim, with a caller-supplied exclusive resource only on older Pipelines. */
export interface TrimRule {
  readonly resource?: string;
  readonly warnings: readonly string[] | undefined;
}

function ownValue<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

export async function trimRule(
  setup: SourceSetup,
  job: string,
  source: string,
): Promise<TrimRule | undefined> {
  const rule = (await readContract(setup)).drop_jobs?.jobs[job];
  const sources = rule?.sources;
  const warnings = ownValue(rule?.warnings, source);
  if (Array.isArray(sources)) {
    return sources.includes(source) ? { warnings } : undefined;
  }
  const resource = ownValue(sources, source);
  return resource === undefined ? undefined : { resource, warnings };
}

/** The rules for a pipe's Python, or undefined where this Pipelines runs settings only. */
export async function readPipeCodeRules(setup: SourceSetup): Promise<PipeCodeRules | undefined> {
  return (await readContract(setup)).client_pipes?.python;
}

/** The tables Pipelines publishes for each source, or undefined where this Pipelines lists none. */
export async function readStaging(setup: SourceSetup): Promise<Staging | undefined> {
  return (await readContract(setup)).staging;
}

export function unknownSource(presets: readonly Preset[], source: string): never {
  const names = presets.map((each) => each.source).join(", ");
  throw new CommandError(
    "not_found",
    `Pipelines' library has no source named ${source}. It has ${names}.`,
  );
}

/** One preset by name, or not_found naming the ones there are. */
export function presetNamed(presets: readonly Preset[], source: string): Preset {
  return presets.find((each) => each.source === source) ?? unknownSource(presets, source);
}

/** Escapes a literal segment for RegExp. */
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** Whether a text fills the template, with any valid name for <connection> and <table>. */
function fillsTemplate(template: string, text: string): boolean {
  if (!template.includes(CONNECTION) && !template.includes(TABLE)) {
    return template === text;
  }
  const parts = template.split(/(<connection>|<table>)/u);
  const pattern = parts
    .map((part) => (part === CONNECTION || part === TABLE ? "[a-z][a-z0-9_]*" : literal(part)))
    .join("");
  return new RegExp(`^${pattern}$`, "u").test(text);
}

/** Whether a load matches the job template, with any valid name for <connection> and <table>. */
export function isJob(job: string, load: string): boolean {
  return fillsTemplate(job, load);
}

/**
 * The preset that reads the settings file, for any of its connections, such as bigquery for
 * bigquery_vendor.json.
 */
export function presetOfFile(presets: readonly Preset[], file: string): Preset | undefined {
  return presets.find((each) => fillsTemplate(each.file, file));
}

/** The preset whose loads include the load, such as veracore for veracore_east_load. */
export function presetOfLoad(presets: readonly Preset[], load: string): Preset | undefined {
  return presets.find(({ loads }) => loads.some((job) => isJob(job, load)));
}
