// How a MotherDuck client's Cube connects (stack/cube/dipper.js).
import { spawnSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, it } from "bun:test";
import { NODE } from "./test/node.ts";
import { tempFolder } from "./test/temp-folder.ts";

const PRINT = `const driver = require("./dipper.js").motherDuckDriver(process.env);
console.log(JSON.stringify({ driver, token: process.env.MOTHERDUCK_TOKEN,
  certificates: require("node:fs").readFileSync(process.env.GRPC_DEFAULT_SSL_ROOTS_FILE_PATH, "utf8").includes("BEGIN CERTIFICATE") }));`;

async function driver(env: Readonly<Record<string, string>>) {
  // Outside this package, whose scripts are modules, Node reads the file as Cube's container does.
  const cwd = await tempFolder();
  for (const file of ["dipper.js", "lake-results.js"]) {
    await copyFile(resolve(import.meta.dirname, "../stack/cube", file), join(cwd, file));
  }
  return spawnSync(NODE, ["-e", PRINT], { cwd, env, encoding: "utf8" });
}

it("reads the client's database alone and keeps the token out of the connection string", async () => {
  const env = { CUBEJS_DB_NAME: "beta_blankets", CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN: "made-up" };
  expect(JSON.parse((await driver(env)).stdout)).toEqual({
    driver: { type: "duckdb", databasePath: "md:beta_blankets?attach_mode=single" },
    token: "made-up",
    // Cube's image has none.
    certificates: true,
  });
});

it.each([
  { CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN: "made-up" },
  { CUBEJS_DB_NAME: "beta?attach_mode=workspace", CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN: "made-up" },
  { CUBEJS_DB_NAME: "beta_blankets" },
])("refuses to start without a plain database name and a token", async (env) => {
  const { status, stderr } = await driver(env);
  expect(status).not.toBe(0);
  expect(stderr).toContain("Set CUBEJS_DB_NAME and CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN");
});
