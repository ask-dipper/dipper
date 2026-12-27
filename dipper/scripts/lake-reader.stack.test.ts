// stack/lake-reader.sh with real Docker, over a made-up DuckLake with its catalog in Postgres, laid
// out as a client's is. It has its own client, volumes, network, Compose project and port, and
// removes them all. Cube then answers over the lake it switched to (stack/cube/lake-results.js).
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, onTestFinished } from "bun:test";
import { loadQuery } from "../packages/core/src/cube/client.ts";
import { tempFolder } from "./test/temp-folder.ts";

const ROOT = resolve(import.meta.dirname, "..");
const CUBE = "cubejs/cube:v1.8.15";
// The one compose.yaml runs.
const POSTGRES =
  "postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328";
const DISK_ROOT = "/var/lib/analytics/lake/";
const PASSWORD = "made-up-reader";
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

const CUBE_JS = `const dipper = require("../../stack/cube/dipper.js");
module.exports = { driverFactory: dipper.lakeDriver };
`;
const MODEL = `cubes:
  - name: orders
    sql_table: lake.shop.orders
    measures: [{ name: count, type: count }]
    dimensions: [{ name: order_id, sql: order_id, type: number, primary_key: true, public: true }]
`;
// Two data files, a delete file, and an older table that only earlier snapshots read.
const LAKE = [
  "CREATE SCHEMA lake.shop",
  "CREATE TABLE lake.shop.orders AS SELECT i AS order_id FROM range(5000) t(i)",
  "INSERT INTO lake.shop.orders SELECT i FROM range(5000, 9000) t(i)",
  "DELETE FROM lake.shop.orders WHERE order_id % 7 = 0 AND order_id < 5000",
  "CREATE TABLE lake.shop.dropped AS SELECT i FROM range(3000) t(i)",
  "DROP TABLE lake.shop.dropped",
];
/** A script that runs statements on the lake, as a load does. */
const onLake = (statements: readonly string[]) => `
const { DuckDBInstance } = require("@duckdb/node-api");
(async () => {
  const lake = await (await DuckDBInstance.create()).connect();
  for (const sql of [
    "INSTALL postgres", "INSTALL ducklake", "LOAD postgres", "LOAD ducklake",
    "ATTACH 'ducklake:postgres:' AS lake (DATA_PATH '${DISK_ROOT}', METADATA_SCHEMA 'lake')",
    ...${JSON.stringify(statements)},
  ]) await lake.run(sql);
})().catch((error) => { console.error(error.message); process.exit(1); });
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

/** Runs a command over a lake volume, at /to, with any other volumes. */
function inVolume(name: string, command: string, ...mounts: string[]): string {
  const volumes = [`${name}:/to`, ...mounts].flatMap((mount) => ["-v", mount]);
  return docker(
    "run",
    "--rm",
    "--network=none",
    ...volumes,
    "--entrypoint=sh",
    CUBE,
    "-ec",
    command,
  );
}

function writeLake(name: string, volume: string, ...statements: string[]): void {
  docker(
    ...["run", "--rm", "--network", name, "-v", `${volume}:${DISK_ROOT}`, "-e", "PGHOST=catalog"],
    ...["-e", "PGUSER=ducklake", "-e", "PGPASSWORD=made-up-writer", "-e", "PGDATABASE=ducklake"],
    ...["--entrypoint=node", CUBE, "-e", onLake(statements)],
  );
}

/** How many orders Cube says there are, asked past Cube's own cache as a dated report asks. */
async function countOrders(port: number): Promise<unknown> {
  const cube = {
    apiUrl: `http://127.0.0.1:${String(port)}/cubejs-api/v1`,
    secret: "made-up",
    freshRows: { usedRollup: false },
  };
  const { rows } = await loadQuery(cube, {
    query: { measures: ["orders.count"] },
    groups: [],
    timezone: "UTC",
    modelGroups: async () => Promise.resolve([]),
  });
  return rows[0]?.["orders.count"];
}

/** Starts Postgres with the lake's catalog, and fills the volume through DuckLake. */
function makeLake(name: string, volume: string): (sql: string) => string {
  docker(
    ...["run", "-d", "--name", `${name}-catalog`, "--network", name, "--network-alias", "catalog"],
    ...["-e", "POSTGRES_USER=ducklake", "-e", "POSTGRES_PASSWORD=made-up-writer", POSTGRES],
  );
  docker(
    ...["exec", `${name}-catalog`, "sh", "-c"],
    "until pg_isready -h 127.0.0.1 -U ducklake; do sleep 0.2; done",
  );
  const psql = (sql: string) =>
    docker(
      ...[
        "exec",
        `${name}-catalog`,
        "psql",
        "-U",
        "ducklake",
        "-v",
        "ON_ERROR_STOP=1",
        "-Atc",
        sql,
      ],
    );
  // Cube signs in as a reader, as it does to a client's catalog.
  psql(`CREATE ROLE ducklake_reader LOGIN PASSWORD '${PASSWORD}'; CREATE SCHEMA lake;
    GRANT USAGE ON SCHEMA lake TO ducklake_reader;
    ALTER DEFAULT PRIVILEGES IN SCHEMA lake GRANT SELECT ON TABLES TO ducklake_reader;`);
  writeLake(name, volume, ...LAKE);
  return psql;
}

it("switches only to a volume that holds the lake its catalog describes", async () => {
  const home = await tempFolder();
  const name = `lake-reader-${randomUUID()}`;
  const project = `dipper-${name}`;
  const dir = join(home, name);
  const [first, second, other] = ["first", "second", "other"].map((each) => `${name}-${each}`);
  if (first === undefined || second === undefined || other === undefined) {
    throw new Error("Expected three volumes.");
  }
  onTestFinished(() => {
    const ids = docker("ps", "-aq", "--filter", `label=com.docker.compose.project=${project}`);
    spawnSync("docker", ["rm", "-fv", `${name}-catalog`, ...ids.split("\n").filter(Boolean)]);
    // One of these may not exist when the test stopped early, so each goes on its own.
    for (const network of [name, `${project}_default`]) {
      spawnSync("docker", ["network", "rm", network]);
    }
    spawnSync("docker", ["volume", "rm", "-f", first, second, other]);
  });

  await mkdir(join(dir, "model"), { recursive: true });
  await mkdir(join(home, "data", "cube-drafts"), { recursive: true });
  execFileSync("git", ["init", "--quiet", dir]);
  await writeFile(join(dir, "cube.js"), CUBE_JS);
  await writeFile(join(dir, "model", "orders.yml"), MODEL);
  await writeFile(join(dir, ".gitignore"), ".env\n");
  await writeFile(join(dir, "dipper.env"), `DIPPER_HOST=${hostname()}\n`);
  const env = join(dir, ".env");
  const offset = await freeOffset();
  const lines = [
    "CUBEJS_API_SECRET=made-up",
    "CUBEJS_DB_TYPE=duckdb",
    "CUBEJS_DB_DUCKDB_EXTENSIONS=ducklake,postgres",
    "PGHOST=catalog",
    "PGPORT=5432",
    "PGDATABASE=ducklake",
    "PGUSER=ducklake_reader",
    `PGPASSWORD=${PASSWORD}`,
    `DIPPER_PORT_OFFSET=${String(offset)}`,
    `DIPPER_LAKE_NETWORK=${name}`,
    'DIPPER_READY_QUERY={"dimensions":["orders.order_id"],"limit":1}',
    `DIPPER_LAKE_VOLUME=${first}`,
  ];
  await writeFile(env, `${lines.join("\n")}\n`, { mode: 0o600 });
  docker("network", "create", name);
  for (const volume of [first, second, other]) {
    docker("volume", "create", volume);
  }
  const psql = makeLake(name, first);
  inVolume(second, "cp -a /from/. /to/", `${first}:/from:ro`);
  inVolume(other, "echo unrelated >/to/readme.txt");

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
      [...set, "bash", "stack/lake-reader.sh", "disk", volume],
      { cwd: ROOT, encoding: "utf8", timeout: 100_000 },
    );
    const text = stdout + stderr;
    expect(text).not.toContain(PASSWORD);
    return { status, text };
  };
  const settings = async () => readFile(env, "utf8");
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
  // Files only an earlier snapshot reads count too.
  expect(passed.text).toContain("The volume has all 4 files the lake's catalog lists.");
  expect(cube()).toEndWith(`healthy ${first}`);
  const [before, running] = [await settings(), cube()];

  const refuses = async (volume: string, reason: string) => {
    const refused = move(volume);
    expect(refused.text).toContain(reason);
    expect(refused.text).toContain("Keep launches paused");
    expect(refused.status).toBe(1);
    expect(await settings()).toBe(before);
    expect(cube()).toBe(running);
  };

  const inBucket = "s3://fixture/data/";
  const setRoot = (root: string) =>
    psql(`UPDATE lake.ducklake_metadata SET value='${root}' WHERE key='data_path'`);
  setRoot(inBucket);
  await refuses(second, `still points at ${inBucket}`);
  setRoot(DISK_ROOT);

  await refuses(other, "4 of 4 files failed");

  // Damage one file at a time, from the live table, then from the dropped one.
  const live = inVolume(second, "find /to/shop/orders -name '*.parquet' | sort | head -n 1");
  const old = inVolume(second, "find /to/shop/dropped -name '*.parquet'");
  expect(live).toStartWith("/to/shop/orders/");
  const damage = [
    [live, 'rm "$F"', "is missing"],
    [old, 'rm "$F"', "is missing"],
    [live, 'chmod 000 "$F"', "can't be read by its owner"],
    [live, 'printf x >>"$F"', "bytes, not"],
    [live, 'head -c "$(stat -c %s "$F")" /dev/zero >/tmp/z; cat /tmp/z >"$F"', "is not a whole"],
  ] as const;
  for (const [path, command, problem] of damage) {
    inVolume(second, `F=${path}; ${command}`);
    await refuses(
      second,
      `${path.replace("/to/", "")} ${problem === "bytes, not" ? "has" : problem}`,
    );
    inVolume(second, "rm -rf /to/shop; cp -a /from/. /to/", `${first}:/from:ro`);
  }

  psql("ALTER ROLE ducklake_reader PASSWORD 'changed'");
  await refuses(second, "Couldn't read the lake's catalog (28P01)");
  psql(`ALTER ROLE ducklake_reader PASSWORD '${PASSWORD}'`);

  // The login works, but one catalog table is closed to it.
  psql("REVOKE SELECT ON lake.ducklake_delete_file FROM ducklake_reader");
  await refuses(second, "Couldn't read the lake's catalog (42501)");
  psql("GRANT SELECT ON lake.ducklake_delete_file TO ducklake_reader");

  // A lake whose rows are all stored in its catalog.
  psql(
    "CREATE TABLE lake.kept AS SELECT * FROM lake.ducklake_data_file; DELETE FROM lake.ducklake_data_file",
  );
  psql(
    "CREATE TABLE lake.kept_deletes AS SELECT * FROM lake.ducklake_delete_file; DELETE FROM lake.ducklake_delete_file",
  );
  await refuses(second, "stored in the catalog itself");
  psql("INSERT INTO lake.ducklake_data_file SELECT * FROM lake.kept; DROP TABLE lake.kept");
  psql(
    "INSERT INTO lake.ducklake_delete_file SELECT * FROM lake.kept_deletes; DROP TABLE lake.kept_deletes",
  );

  expect(move(second)).toMatchObject({ status: 0 });
  expect(cube()).toEndWith(`healthy ${second}`);
  const after = await settings();
  expect(after).toContain(`DIPPER_LAKE_VOLUME=${second}\n`);
  expect(move(second)).toMatchObject({ status: 0 });
  expect(await settings()).toBe(after);
  expect(cube()).toEndWith(`healthy ${second}`);

  // A repeated query leaves the lake's files alone, until a load changes its table.
  const count = async () => countOrders(4000 + offset);
  expect(await count()).toBe(8285);
  inVolume(second, "mv /to/shop /to/away");
  expect(await count()).toBe(8285);
  inVolume(second, "mv /to/away /to/shop");
  writeLake(name, second, "INSERT INTO lake.shop.orders SELECT i FROM range(9000, 9500) t(i)");
  expect(await count()).toBe(8785);

  // A compaction drops a catalog table Cube remembers, which leaves its DuckDB unable to read.
  writeLake(
    name,
    second,
    "INSERT INTO lake.shop.orders VALUES (9500)",
    "ALTER TABLE lake.shop.orders ADD COLUMN note VARCHAR",
    "INSERT INTO lake.shop.orders VALUES (9501, 'made up')",
  );
  expect(await count()).toBe(8787);
  const inlined = () => psql("SELECT count(*) FROM lake.ducklake_inlined_data_tables");
  const kept = Number(inlined());
  writeLake(name, second, "CALL ducklake_flush_inlined_data('lake')");
  expect(Number(inlined())).toBeLessThan(kept);
  expect(await count()).toBe(8787);
  // The DuckDB that crashed leaves no session behind in the catalog.
  const names = () =>
    psql(`SELECT count(DISTINCT application_name) FROM pg_stat_activity
      WHERE application_name LIKE 'dipper-cube-%'`);
  for (let tries = 0; tries < 20 && names() !== "1"; tries += 1) {
    await Bun.sleep(100);
  }
  expect(names()).toBe("1");
}, 240_000);
