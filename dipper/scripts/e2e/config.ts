import { basename, join } from "node:path";
import type { Config } from "@dipper/core";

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
    warehouse?.kind === "ducklake" &&
    CUBE.test(cube.apiUrl) &&
    localDagster(dagsterUrl, mode)
  );
}

function localDagster(url: string | undefined, mode: "connectors" | "bucket"): boolean {
  return mode === "bucket" ? url === undefined : DAGSTER.test(url ?? "");
}
