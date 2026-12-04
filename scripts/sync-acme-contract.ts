import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

const REPO_ROOT = resolve(import.meta.dirname, "..");

/** The 15 Pipelines sources populated by the Acme fixture generator. */
export const ACME_SOURCES = [
  "shopify_orders",
  "shopify_products",
  "shopify_costs",
  "shopify_sessions",
  "shopify_landing_pages",
  "shopify_customers",
  "shopify_discounts",
  "shopify_inventory",
  "shopify_inventory_history",
  "loop_returns",
  "google_ads",
  "meta_ads_objects",
  "meta_ads_insights",
  "meta_ads_breakdowns",
  "tiktok_ads",
] as const;

const ColumnSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  type: Type.String({ minLength: 1 }),
});

const PipelinesContractSchema = Type.Object({
  staging: Type.Object({
    by_source: Type.Record(Type.String(), Type.Record(Type.String(), Type.Array(ColumnSchema))),
  }),
  coverage: Type.Object({
    columns: Type.Array(ColumnSchema),
  }),
});

export type AcmeColumn = Static<typeof ColumnSchema>;

export interface AcmeStagingContract {
  toolkit_version: string;
  staging: Record<string, AcmeColumn[]>;
  coverage: AcmeColumn[];
}

interface ParsedArgs {
  check: boolean;
  pipelinesDir?: string;
}

/** Find a sibling Pipelines checkout by walking up ancestors of `startDir`. */
export function findPipelinesDir(startDir: string = REPO_ROOT): string {
  let current = resolve(startDir);
  let parent = dirname(current);
  while (parent !== current) {
    const candidate = join(current, "pipelines");
    if (hasPipelinesContract(candidate)) {
      return candidate;
    }
    current = parent;
    parent = dirname(current);
  }
  const rootCandidate = join(current, "pipelines");
  if (hasPipelinesContract(rootCandidate)) {
    return rootCandidate;
  }
  throw new Error(
    `Could not locate sibling pipelines checkout with contract.json above ${startDir}`,
  );
}

function hasPipelinesContract(dir: string): boolean {
  return (
    existsSync(join(dir, "contract.json")) &&
    existsSync(join(dir, "examples", "sample-client", "toolkit.env"))
  );
}

/** Extract `TOOLKIT_VERSION` from a Pipelines `toolkit.env` file. */
export function parseToolkitVersion(toolkitEnv: string): string {
  const match = /^TOOLKIT_VERSION=([^\s#]+)$/m.exec(toolkitEnv);
  if (match === null || match[1] === undefined || match[1] === "") {
    throw new Error("toolkit.env does not declare TOOLKIT_VERSION=<version>");
  }
  return match[1];
}

/** Filter and validate the full Pipelines contract down to Acme's 15 sources. */
export function buildAcmeStagingContract(
  rawContract: unknown,
  toolkitVersion: string,
  sources: readonly string[] = ACME_SOURCES,
): AcmeStagingContract {
  const parsed = Value.Parse(PipelinesContractSchema, rawContract);
  const unsorted = collectSourceTables(parsed.staging.by_source, sources);
  const staging: Record<string, AcmeColumn[]> = {};
  for (const table of Object.keys(unsorted).toSorted()) {
    staging[table] = unsorted[table] ?? [];
  }
  return {
    toolkit_version: toolkitVersion,
    staging,
    coverage: parsed.coverage.columns.map(({ name, type }) => ({ name, type })),
  };
}

function collectSourceTables(
  bySource: Record<string, Record<string, AcmeColumn[]>>,
  sources: readonly string[],
): Record<string, AcmeColumn[]> {
  const tables: Record<string, AcmeColumn[]> = {};
  for (const source of sources) {
    const sourceTables = bySource[source];
    if (!sourceTables) {
      throw new Error(`Pipelines contract is missing staging source: ${source}`);
    }
    for (const [tableName, columns] of Object.entries(sourceTables)) {
      tables[tableName] = columns.map(({ name, type }) => ({ name, type }));
    }
  }
  return tables;
}

export interface SyncResult {
  changed: boolean;
  toolkitVersion: string;
  tableCount: number;
  driftedFiles: string[];
}

/** Sync (or verify with `check: true`) Acme's staging contract and `toolkit.env`. */
export async function syncAcmeContract(options: {
  pipelinesDir?: string;
  repoRoot?: string;
  check?: boolean;
}): Promise<SyncResult> {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const pipelinesDir = resolvePipelinesOption(options.pipelinesDir, repoRoot);
  const toolkitSrc = join(pipelinesDir, "examples", "sample-client", "toolkit.env");
  const contractSrc = join(pipelinesDir, "contract.json");
  const [rawContractText, toolkitEnvText] = await Promise.all([
    readFile(contractSrc, "utf8"),
    readFile(toolkitSrc, "utf8"),
  ]);
  const toolkitVersion = parseToolkitVersion(toolkitEnvText);
  const contract = buildAcmeStagingContract(JSON.parse(rawContractText), toolkitVersion);
  const nextContractText = `${JSON.stringify(contract, null, 2)}\n`;
  const contractDest = join(repoRoot, "fixtures", "client", "generator", "staging-contract.json");
  const toolkitDest = join(repoRoot, "fixtures", "client", "toolkit.env");
  const driftedFiles = await applyOrCheckFiles(
    [
      { path: contractDest, next: nextContractText },
      { path: toolkitDest, next: toolkitEnvText },
    ],
    Boolean(options.check),
  );
  return {
    changed: driftedFiles.length > 0,
    toolkitVersion,
    tableCount: Object.keys(contract.staging).length,
    driftedFiles,
  };
}

function resolvePipelinesOption(pipelinesDir: string | undefined, repoRoot: string): string {
  if (pipelinesDir === undefined || pipelinesDir === "") {
    return findPipelinesDir(repoRoot);
  }
  const resolved = resolve(pipelinesDir);
  if (!hasPipelinesContract(resolved)) {
    throw new Error(`Pipelines directory is missing contract.json or toolkit.env: ${resolved}`);
  }
  return resolved;
}

async function applyOrCheckFiles(
  targets: readonly { path: string; next: string }[],
  check: boolean,
): Promise<string[]> {
  const drifted: string[] = [];
  for (const target of targets) {
    const current = existsSync(target.path) ? await readFile(target.path, "utf8") : "";
    if (current === target.next) {
      continue;
    }
    drifted.push(target.path);
    if (!check) {
      await writeFile(target.path, target.next, "utf8");
    }
  }
  return drifted;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let check = false;
  let pipelinesDir: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      check = true;
    } else if (arg === "--pipelines") {
      pipelinesDir = nextFlagValue(argv, i);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }
  return pipelinesDir === undefined ? { check } : { check, pipelinesDir };
}

function nextFlagValue(argv: readonly string[], index: number): string {
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("--")) {
    throw new Error("--pipelines requires a directory path");
  }
  return value;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseCliArgs(argv);
  const result = await syncAcmeContract(args);
  if (args.check && result.changed) {
    console.error(
      `Acme contract drifted from Pipelines ${result.toolkitVersion}:\n${result.driftedFiles.join("\n")}`,
    );
    return 1;
  }
  const verb = args.check ? "Verified" : result.changed ? "Synced" : "Up to date";
  console.log(
    `${verb}: Pipelines ${result.toolkitVersion} (${String(result.tableCount)} staging tables)`,
  );
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
