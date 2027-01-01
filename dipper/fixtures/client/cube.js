// Acme's Cube configuration: how Cube reaches its warehouse file and reads each caller's groups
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

module.exports = {
  // Dipper signs each request with the caller's groups, and Cube's access policies read them.
  contextToGroups: ({ securityContext }) => securityContext.groups ?? [],
  ...dipper({ model: MODEL }),
  // One DuckDB file, attached under the database name that Acme's tables start with.
  driverFactory: () => ({
    type: "duckdb",
    initSql: "ATTACH '/lake/warehouse.duckdb' AS lake (READ_ONLY)",
  }),
};
