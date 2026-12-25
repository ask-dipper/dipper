import { basename, join } from "node:path";
import { readConfig, type Config } from "@dipper/core";

const CUBE = /^http:\/\/127\.0\.0\.1:[1-9][0-9]*\/cubejs-api\/v1$/u;
const DAGSTER = /^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/u;

/** Refuse a direct invocation with ordinary Dipper or client settings. */
export function isLocalRun(config: Config, mode: "connectors" | "bucket" = "connectors"): boolean {
  const { dataDir, repoDir, sources, cube, dagsterUrl, warehouse } = config;
  return (
    dataDir !== undefined &&
    basename(dataDir).startsWith("dipper-e2e.") &&
    repoDir === join(dataDir, "client") &&
    sources?.settingsDir === join(dataDir, "sources") &&
    disposable(warehouse) &&
    CUBE.test(cube.apiUrl) &&
    localDagster(dagsterUrl, mode)
  );
}

/** The run's own lake, or the MotherDuck database stack/e2e.sh makes and drops. */
function disposable(warehouse: Config["warehouse"]): boolean {
  return (
    warehouse?.kind === "ducklake" ||
    (warehouse?.kind === "motherduck" &&
      /^dipper_e2e_[0-9a-f]{16}$/u.test(warehouse.database ?? ""))
  );
}

/** What the run's tables start with: the lake's name, or the MotherDuck database's. */
export const catalog = (): string => readConfig().warehouse?.database ?? "lake";

function localDagster(url: string | undefined, mode: "connectors" | "bucket"): boolean {
  return mode === "bucket" ? url === undefined : DAGSTER.test(url ?? "");
}
