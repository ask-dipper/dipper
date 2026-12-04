// Acme's Cube configuration: how Cube reaches the lake and reads each caller's groups
// (docs/cube-conventions.md#connection). Cube loads it with require(). Another client's stack
// mounts that client's own cube.js and model instead (concept/hosting.md#local-stack).
const { existsSync } = process.getBuiltinModule("node:fs");

// The model folder is `model` beside this file, or Acme's own repo where the local stack mounts
// it and points Cube at it (stack/acme.compose.yaml).
const REPO_MODEL = "/lake/repo/model";
const MODEL = existsSync(REPO_MODEL) ? REPO_MODEL : "/cube/conf/model";

// Dipper's part of the configuration: Cube loads a changed model file at once, and runs a draft
// metric apart from the live model (docs/cube-conventions.md#connection). The stack mounts it at
// /stack/cube/dipper.js, which is where this path leads from /cube/conf as it does from here.
const dipper = require("../../stack/cube/dipper.js");

// A stack with a lake mounts its data files at /lake/data. DuckDB attaches the lake read-only as
// `lake`, the name dbt writes into its views. The lake keeps the data path of the machine that
// wrote it, so the mounted path overrides it. Cube logs and skips a failed ATTACH, so each such
// stack's readiness check queries a lake table (concept/data-stack.md#warehouse).
const LAKE = "/lake";
const OPTIONS = `DATA_PATH '${LAKE}/data/', OVERRIDE_DATA_PATH TRUE, READ_ONLY`;

// The catalog is a DuckDB file mounted beside the data, or else a database in a Postgres, such as
// the one of the stack that loads the lake (stack/lake.compose.yaml). DuckDB's Postgres client
// reads the read-only login and the database from the container's PGHOST, PGPORT, PGUSER,
// PGPASSWORD, and PGDATABASE. Every writer keeps the catalog tables in the schema `lake`.
const attachLake = () =>
  existsSync(`${LAKE}/catalog.duckdb`)
    ? `ATTACH 'ducklake:${LAKE}/catalog.duckdb' AS lake (${OPTIONS})`
    : `ATTACH 'ducklake:postgres:' AS lake (${OPTIONS}, METADATA_SCHEMA 'lake')`;

module.exports = {
  // Dipper signs each request with the caller's groups, and Cube's access policies read them.
  contextToGroups: ({ securityContext }) => securityContext.groups ?? [],
  ...dipper({ model: MODEL }),
  driverFactory: () => ({
    type: "duckdb",
    ...(existsSync(`${LAKE}/data`) ? { initSql: attachLake() } : {}),
  }),
};
