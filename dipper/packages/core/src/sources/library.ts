// Dipper's standard library of sources, read from the contract.json of the toolkit the client
// pins (concept/connectors.md#the-standard-library): which sources client.yaml may turn on, the
// settings each takes there, its settings file, and the form a person fills that file in with. A
// contract older than OLDEST_TOOLKIT is refused, so everything read here is in every contract it takes.
import { readFile } from "node:fs/promises";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import type { PipelineJobs } from "../loads/listable.ts";
import { JOB_ROLE_TAG, LISTED_ROLES } from "../loads/connector-jobs.ts";
import { ifMissing } from "../repo/files.ts";
import { byVersion, NIGHTLY, OLDEST_TOOLKIT, pinnedVersion } from "../toolkit/releases.ts";
import { requireEncryption } from "./encrypt.ts";
import { KeyField } from "./schemas.ts";
import { parsedJson } from "../json.ts";

const Form = Type.Object({
  hosts: Type.Array(Type.String()),
  fields: Type.Array(KeyField),
});

/** A JSON Schema, as Dipper Connectors publishes one. */
const Schema = Type.Record(Type.String(), Type.Unknown());

/** One column of a table Dipper Connectors publishes. */
const StagingColumn = Type.Object({
  name: Type.String(),
  type: Type.String(),
  // Whether it holds personal data. Toolkits up to 8.2.0 don't say.
  pii: Type.Optional(Type.Boolean()),
});

/** The staging tables Dipper Connectors builds from each source's loads, with every column. */
const Staging = Type.Object({
  schema: Type.String(),
  by_source: Type.Record(Type.String(), Type.Record(Type.String(), Type.Array(StagingColumn))),
});
export type Staging = Static<typeof Staging>;

/** The layout of contract.json Dipper reads, which Dipper Connectors raises when it changes the layout. */
const FORMAT = 1;

/** The parts of contract.json Dipper reads. Dipper Connectors may add more. */
const Contract = Type.Object({
  format: Type.Literal(FORMAT),
  staging: Staging,
  ducklake_relocation: Type.Unknown(),
  client_yaml: Type.Object({
    cadences: Type.Array(Type.String()),
    lanes: Type.Record(Type.String(), Type.String()),
    connectors: Type.Record(Type.String(), Type.String()),
    settings: Type.Record(Type.String(), Type.Array(Type.String())),
    blocks: Type.Record(Type.String(), Schema),
  }),
  startable_jobs: Type.Object({
    role_tag: Type.Literal(JOB_ROLE_TAG),
    // Every role a job can have. Toolkits up to 8.2.0 don't list them.
    role_values: Type.Optional(
      Type.Intersect(
        LISTED_ROLES.map((role) => Type.Array(Type.String(), { contains: Type.Literal(role) })),
      ),
    ),
    by_source: Type.Record(Type.String(), Type.Record(Type.String(), Type.Unknown())),
  }),
  drop_jobs: Type.Object({
    jobs: Type.Record(
      Type.String(),
      Type.Object({
        // Only the history trim has these: the sources it takes, and what each loses with its rows.
        sources: Type.Optional(Type.Array(Type.String())),
        warnings: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String()))),
      }),
    ),
  }),
  secrets_folder: Type.Object({
    encryption: Type.Unknown(),
    files: Type.Record(Type.String(), Type.String()),
    forms: Type.Record(Type.String(), Form),
  }),
  client_pipes: Type.Object({
    python: Type.Object({ imports: Type.Array(Type.String()) }),
  }),
});

type Contract = Static<typeof Contract>;

const Formatted = Type.Object({ format: Type.Number() });

/** A contract from before OLDEST_TOOLKIT, whose jobs carry no role. */
const TooOld = Type.Object({
  startable_jobs: Type.Object({ role_tag: Type.Optional(Type.Never()) }),
});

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
  /** The JSON Schema of its block in client.yaml. Undefined for a client's own pipe. */
  readonly block?: Static<typeof Schema>;
  /**
   * The connector it belongs to, the outside tool it loads from, such as shopify for every Shopify
   * source. Undefined for a client's own pipe.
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
  /** Dipper Connectors' settings folder, as this machine sees it. */
  readonly settingsDir: string;
  /** The client repo, whose toolkit.env pins the toolkit version. */
  readonly repoDir: string;
}

/** The fastest cadence of each lane that isn't named after its cadence. */
const FASTEST: Readonly<Record<string, string>> = {
  sub_hourly: "every_5_minutes",
  quarter_hourly: "every_15_minutes",
};

/**
 * The cadences a lane allows, fastest first: from the lane's fastest cadence. A lane Dipper
 * doesn't know allows none, so it never offers a cadence Dipper Connectors would reject.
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
  const { cadences, lanes, settings, blocks, connectors } = contract.client_yaml;
  const { files, forms } = contract.secrets_folder;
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

/** The parts a client's own pipe lacks, and a form, which a file set up by hand has none of. */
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

/** Says which toolkit the client is on and how to move it, for a contract Dipper no longer reads. */
async function tooOld({ contract, repoDir }: SourceSetup): Promise<CommandError> {
  const pinned = await pinnedVersion(repoDir);
  const rest = "Queries and apps still work.";
  if (pinned !== undefined && pinned !== NIGHTLY && byVersion(pinned, OLDEST_TOOLKIT) < 0) {
    return new CommandError(
      "not_set_up",
      `This workspace runs Dipper Connectors ${pinned}, and Dipper's source and load commands need ${OLDEST_TOOLKIT} or later. Whoever hosts the workspace builds a newer toolkit, sets TOOLKIT_VERSION to it in the client repo's toolkit.env and restarts. ${rest}`,
    );
  }
  return new CommandError(
    "not_set_up",
    `The contract at ${contract} is from a version of Dipper Connectors before ${OLDEST_TOOLKIT}, the oldest Dipper's source and load commands can use. Point DIPPER_CONNECTORS_CONTRACT at the contract.json of the toolkit that toolkit.env pins, as pnpm client:restart does. ${rest}`,
  );
}

function unknownFormat(format: number): CommandError {
  return new CommandError(
    "not_set_up",
    `This version of Dipper Connectors writes contract.json in format ${String(format)}, and this version of Dipper reads only format ${String(FORMAT)}. Whoever hosts the workspace updates Dipper, or sets TOOLKIT_VERSION in the client repo's toolkit.env to an older toolkit, and restarts. Queries and apps still work.`,
  );
}

/** The parts of the contract Dipper reads, or why it can't. */
async function readContract(setup: SourceSetup): Promise<Contract> {
  const text = await readFile(setup.contract, "utf8").catch(ifMissing(undefined));
  if (text === undefined) {
    throw new CommandError(
      "not_set_up",
      `There is no Dipper Connectors contract at ${setup.contract}.`,
    );
  }
  const value = parsedJson(text);
  if (value === undefined) {
    throw new CommandError("upstream", "Dipper Connectors' contract.json isn't JSON.");
  }
  if (Value.Check(Formatted, value) && value.format !== FORMAT) {
    throw unknownFormat(value.format);
  }
  if (Value.Check(TooOld, value)) {
    throw await tooOld(setup);
  }
  if (!Value.Check(Contract, value)) {
    throw new CommandError(
      "upstream",
      "Dipper Connectors' contract.json lacks the sources Dipper reads.",
    );
  }
  return value;
}

const Relocation = Type.Object({
  move_job: Type.Literal("lake_move"),
  rollback_job: Type.Literal("lake_rollback"),
  confirmation_setting: Type.Literal("confirm"),
  bucket_env: Type.Literal("DUCKLAKE_MOVE_BUCKET"),
  host_command: Type.Literal("lake-cutover"),
});

/** Whether the lake move works the way Dipper starts it. */
export async function canMoveLake(setup: SourceSetup): Promise<boolean> {
  return Value.Check(Relocation, (await readContract(setup)).ducklake_relocation);
}

/** The jobs that delete, which are never loads. */
export async function pipelineJobs(setup: SourceSetup): Promise<PipelineJobs> {
  return { drops: new Set(Object.keys((await readContract(setup)).drop_jobs.jobs)) };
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

/** What client.yaml may set in each of its mappings, by the mapping's dotted path. */
export async function readClientSettings(
  setup: SourceSetup,
): Promise<Readonly<Record<string, readonly string[]>>> {
  return (await readContract(setup)).client_yaml.settings;
}

/** Dipper Connectors' rules for a pipe's Python: the modules its code may import. */
export interface PipeCodeRules {
  readonly imports: readonly string[];
}

/**
 * What trimming the source's history also takes, which a person confirms first. Undefined for a
 * source the job doesn't trim, or doesn't say this of.
 */
export async function trimWarnings(
  setup: SourceSetup,
  job: string,
  source: string,
): Promise<readonly string[] | undefined> {
  const rule = (await readContract(setup)).drop_jobs.jobs[job];
  return rule?.sources?.includes(source) === true ? rule.warnings?.[source] : undefined;
}

/** The rules for a pipe's Python. */
export async function readPipeCodeRules(setup: SourceSetup): Promise<PipeCodeRules> {
  return (await readContract(setup)).client_pipes.python;
}

/** The tables Dipper Connectors publishes for each source. */
export async function readStaging(setup: SourceSetup): Promise<Staging> {
  return (await readContract(setup)).staging;
}

export function unknownSource(presets: readonly Preset[], source: string): never {
  const names = presets.map((each) => each.source).join(", ");
  throw new CommandError(
    "not_found",
    `The connector library has no source named ${source}. It has ${names}.`,
  );
}

/** One preset by name, or not_found naming the ones there are. */
export function presetNamed(presets: readonly Preset[], source: string): Preset {
  return presets.find((each) => each.source === source) ?? unknownSource(presets, source);
}

/** Escapes a literal segment for RegExp. */
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** Whether a text fills the template, with any valid name for <connection> and <table>. */
export function fillsTemplate(template: string, text: string): boolean {
  if (!template.includes(CONNECTION) && !template.includes(TABLE)) {
    return template === text;
  }
  const parts = template.split(/(<connection>|<table>)/u);
  const pattern = parts
    .map((part) => (part === CONNECTION || part === TABLE ? "[a-z][a-z0-9_]*" : literal(part)))
    .join("");
  return new RegExp(`^${pattern}$`, "u").test(text);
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
  return presets.find(({ loads }) => loads.some((job) => fillsTemplate(job, load)));
}
