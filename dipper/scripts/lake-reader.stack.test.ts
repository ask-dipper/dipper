// stack/lake-reader.sh with real Docker, over copies of the test run's made-up DuckLake. It has its
// own client, volumes, network, Compose project and port, and removes them all.
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, onTestFinished } from "bun:test";
import { readTestStack } from "@dipper/core";
import { tempFolder } from "./test/temp-folder.ts";

const ROOT = resolve(import.meta.dirname, "..");
const IMAGE = "cubejs/cube:v1.8.15";
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

// The catalog sits in the volume here, so the test needs no Postgres.
const CUBE_JS = `module.exports = {
  driverFactory: () => ({
    type: "duckdb",
    initSql:
      "ATTACH 'ducklake:/lake/data/catalog.duckdb' AS lake (DATA_PATH '/lake/data/data/', OVERRIDE_DATA_PATH TRUE, READ_ONLY)",
  }),
};
`;
const MODEL = `cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures: [{ name: count, type: count }]
    dimensions: [{ name: order_name, sql: order_name, type: string, primary_key: true, public: true }]
`;

/** An offset whose Cube port is free, high enough to stay clear of stacks people run. */
async function freeOffset(): Promise<number> {
  for (let offset = 99; offset > 60; offset -= 1) {
    const free = await new Promise<boolean>((done) => {
      const server = createServer();
      server.once("error", () => {
        done(false);
      });
      server.listen(4000 + offset, "127.0.0.1", () => {
        server.close(() => {
          done(true);
        });
      });
    });
    if (free) {
      return offset;
    }
  }
  throw new Error("No free Cube port for the test.");
}

/** A volume holding a copy of the test run's lake, which sits beside its repo. */
function lakeVolume(name: string): void {
  const lake = resolve(readTestStack().repoDir, "..");
  docker("volume", "create", name);
  inVolume(name, "cp /from/catalog.duckdb /to/ && cp -R /from/data /to/", `${lake}:/from:ro`);
}

function inVolume(name: string, command: string, ...mounts: string[]): void {
  const volumes = [`${name}:/to`, ...mounts].flatMap((mount) => ["-v", mount]);
  docker("run", "--rm", "--network=none", ...volumes, "--entrypoint=sh", IMAGE, "-ec", command);
}

it("switches to checked files, holds back from ones that fail, and runs again", async () => {
  const home = await tempFolder();
  const name = `lake-reader-${randomUUID()}`;
  const project = `dipper-${name}`;
  const dir = join(home, name);
  const [first, second] = [`${name}-first`, `${name}-second`];
  onTestFinished(() => {
    const ids = docker("ps", "-aq", "--filter", `label=com.docker.compose.project=${project}`);
    if (ids !== "") {
      docker("rm", "-f", ...ids.split("\n"));
    }
    // One of these may not exist when the test stopped early, so each goes on its own.
    for (const network of [name, `${project}_default`]) {
      spawnSync("docker", ["network", "rm", network]);
    }
    spawnSync("docker", ["volume", "rm", "-f", first, second]);
  });

  await mkdir(join(dir, "model"), { recursive: true });
  await mkdir(join(home, "data", "cube-drafts"), { recursive: true });
  execFileSync("git", ["init", "--quiet", dir]);
  await writeFile(join(dir, "cube.js"), CUBE_JS);
  await writeFile(join(dir, "model", "orders.yml"), MODEL);
  await writeFile(join(dir, ".gitignore"), ".env\n");
  await writeFile(join(dir, "dipper.env"), `DIPPER_HOST=${hostname()}\n`);
  await writeFile(
    join(dir, ".env"),
    `${[
      "CUBEJS_API_SECRET=made-up",
      "CUBEJS_DB_TYPE=duckdb",
      "CUBEJS_DB_DUCKDB_EXTENSIONS=ducklake",
      `DIPPER_PORT_OFFSET=${String(await freeOffset())}`,
      `DIPPER_LAKE_VOLUME=${first}`,
      `DIPPER_LAKE_NETWORK=${name}`,
      'DIPPER_READY_QUERY={"dimensions":["orders.order_name"],"limit":1}',
    ].join("\n")}\n`,
    { mode: 0o600 },
  );
  docker("network", "create", name);
  lakeVolume(first);
  lakeVolume(second);

  const move = (volume: string) => {
    const set = [
      `HOME=${home}`,
      `DOCKER_CONFIG=${join(homedir(), ".docker")}`,
      "DIPPER_ENV_FILE=/dev/null",
      `DIPPER_CLIENT_DIR=${dir}`,
      `DIPPER_DATA_DIR=${join(home, "data")}`,
    ];
    const { status, stdout, stderr } = spawnSync(
      "env",
      [...set, "stack/lake-reader.sh", "disk", volume],
      { cwd: ROOT, encoding: "utf8" },
    );
    return { status, text: stdout + stderr };
  };
  const settings = async () => readFile(join(dir, ".env"), "utf8");
  /** The one container of this stack, its health, and the volume it reads. */
  const cube = () =>
    docker(
      "inspect",
      "--format",
      '{{.Id}} {{.State.Health.Status}} {{range .Mounts}}{{if eq .Destination "/lake/data"}}{{.Name}}{{end}}{{end}}',
      docker("ps", "-aq", "--filter", `label=com.docker.compose.project=${project}`),
    );

  const passed = move(first);
  expect(passed).toMatchObject({ status: 0 });
  expect(passed.text).toMatch(/Cube can open all [1-9][0-9]* files/u);
  expect(cube()).toEndWith(`healthy ${first}`);

  // Cube runs as root here and opens any plain file, so a link to a missing one stands for a file
  // that wasn't restored.
  inVolume(second, "ln -s missing.parquet /to/data/lost.parquet");
  const [before, running] = [await settings(), cube()];
  const refused = move(second);
  expect(refused.status).toBe(1);
  expect(refused.text).toContain("Unexpected lake entry /lake/data/data/lost.parquet");
  expect(await settings()).toBe(before);
  expect(cube()).toBe(running);

  inVolume(second, "rm /to/data/lost.parquet");
  expect(move(second)).toMatchObject({ status: 0 });
  expect(cube()).toEndWith(`healthy ${second}`);
  const after = await settings();
  expect(after).toContain(`DIPPER_LAKE_VOLUME=${second}\n`);
  expect(move(second)).toMatchObject({ status: 0 });
  expect(await settings()).toBe(after);
  expect(cube()).toEndWith(`healthy ${second}`);
}, 240_000);
