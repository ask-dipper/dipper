const { existsSync } = process.getBuiltinModule("node:fs");

const REPO_MODEL = "/lake/repo/model";
const MODEL = existsSync(REPO_MODEL) ? REPO_MODEL : "/cube/conf/model";
const dipper = require("../../stack/cube/dipper.js");

module.exports = {
  contextToGroups: ({ securityContext }) => securityContext.groups ?? [],
  ...dipper({ model: MODEL }),
  driverFactory: () =>
    existsSync("/run/dipper-lake-root") || existsSync("/lake/data")
      ? dipper.lakeDriver()
      : { type: "duckdb" },
};
