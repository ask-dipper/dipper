import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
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

/** Find a sibling Pipelines checkout by walking up ancestors of `startDir`. */
export function findPipelinesDir(startDir: string = REPO_ROOT): string {
  for (let dir = resolve(startDir); ; dir = dirname(dir)) {
    const candidate = join(dir, "pipelines");
    if (hasPipelinesContract(candidate)) {
      return candidate;
    }
    if (dirname(dir) === dir) {
      break;
    }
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
  const version = /^TOOLKIT_VERSION=([^\s#]+)$/m.exec(toolkitEnv)?.[1];
  if (version === undefined) {
    throw new Error("toolkit.env does not declare TOOLKIT_VERSION=<version>");
  }
  return version;
}

/** Filter and validate the full Pipelines contract down to Acme's 15 sources. */
export function buildAcmeStagingContract(
  rawContract: unknown,
  toolkitVersion: string,
): AcmeStagingContract {
  const { staging, coverage } = Value.Parse(PipelinesContractSchema, rawContract);
  const tables = ACME_SOURCES.flatMap((source) => {
    const sourceTables = staging.by_source[source];
    if (!sourceTables) {
      throw new Error(`Pipelines contract is missing staging source: ${source}`);
    }
    return Object.entries(sourceTables);
  });
  return {
    toolkit_version: toolkitVersion,
    staging: Object.fromEntries(
      tables
        .toSorted(([a], [b]) => (a < b ? -1 : 1))
        .map(([table, columns]) => [table, columns.map(nameAndType)]),
    ),
    coverage: coverage.columns.map(nameAndType),
  };
}

const nameAndType = ({ name, type }: AcmeColumn): AcmeColumn => ({ name, type });

export interface SyncResult {
  toolkitVersion: string;
  tableCount: number;
  driftedFiles: string[];
}

/** Sync (or verify with `check: true`) Acme's staging contract and `toolkit.env`. */
export async function syncAcmeContract(options: {
  pipelinesDir?: string | undefined;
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
    toolkitVersion,
    tableCount: Object.keys(contract.staging).length,
    driftedFiles,
  };
}

function resolvePipelinesOption(pipelinesDir: string | undefined, repoRoot: string): string {
  if (pipelinesDir === undefined) {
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

async function main(): Promise<number> {
  const { check, pipelines } = parseArgs({
    options: { check: { type: "boolean", default: false }, pipelines: { type: "string" } },
  }).values;
  const result = await syncAcmeContract({ check, pipelinesDir: pipelines });
  const drifted = result.driftedFiles.length > 0;
  if (check && drifted) {
    console.error(
      `Acme contract drifted from Pipelines ${result.toolkitVersion}:\n${result.driftedFiles.join("\n")}`,
    );
    return 1;
  }
  const verb = check ? "Verified" : drifted ? "Synced" : "Up to date";
  console.log(
    `${verb}: Pipelines ${result.toolkitVersion} (${String(result.tableCount)} staging tables)`,
  );
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main();
}
