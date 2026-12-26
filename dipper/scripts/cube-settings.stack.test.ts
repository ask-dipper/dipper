// Resolve the service settings with real Compose. Only `config` reaches Docker.
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { NODE } from "./test/node.ts";
import { tempFolder } from "./test/temp-folder.ts";

const root = resolve(import.meta.dirname, "..");
const cubeDefaults = {
  CUBEJS_CACHE_AND_QUEUE_DRIVER: "memory",
  CUBEJS_COMPILER_CACHE_SIZE: "8",
  CUBEJS_TRANSPILATION_WORKER_THREADS_COUNT: "1",
  MALLOC_ARENA_MAX: "2",
  MALLOC_TRIM_THRESHOLD_: "131072",
  CUBEJS_REFRESH_KEY_LOCAL_TIME: "true",
};
const Preview = Type.Object({
  services: Type.Object({
    cube: Type.Object({ environment: Type.Record(Type.String(), Type.String()) }),
  }),
});

async function cubeSettings(lines: readonly string[]) {
  const docker = Bun.which("docker");
  if (docker === null) {
    throw new Error("Stack tests require Docker Compose.");
  }
  const home = await tempFolder();
  const dir = join(home, "sample");
  await mkdir(join(dir, "model"), { recursive: true });
  execFileSync("git", ["init", "--quiet", dir]);
  await writeFile(join(dir, "cube.js"), "");
  await writeFile(join(dir, ".gitignore"), ".env\n");
  await writeFile(
    join(dir, ".env"),
    [
      "DIPPER_PORT_OFFSET=8",
      "DIPPER_AUTH_SECRET=web-only",
      "DIPPER_GOOGLE_CLIENT_SECRET=oauth-only",
      "DIPPER_POSTMARK_TOKEN=email-only",
      "AI_PROVIDER_KEY=model-only",
      "CUBEJS_API_SECRET=signing",
      ...lines,
    ].join("\n"),
    { mode: 0o600 },
  );
  await writeFile(
    join(home, "docker"),
    [
      "#!/bin/sh",
      'if [ "$1 $2" = "compose up" ]; then',
      '  exec "$REAL_DOCKER" compose --env-file /dev/null config --format json',
      "fi",
    ].join("\n"),
    { mode: 0o700 },
  );
  const result = execFileSync(join(root, "stack/client.sh"), [join(root, "stack/up.sh")], {
    cwd: root,
    env: {
      PATH: [home, resolve(NODE, ".."), "/usr/bin", "/bin"].join(":"),
      HOME: home,
      REAL_DOCKER: docker,
      DOCKER_CONFIG: join(homedir(), ".docker"),
      DIPPER_ENV_FILE: "/dev/null",
      DIPPER_CLIENT_DIR: dir,
      PGPASSWORD: "another-workspace",
      CUBEJS_DB_PASS: "another-workspace",
    },
    encoding: "utf8",
  });
  const raw: unknown = JSON.parse(result);
  return Value.Parse(Preview, raw).services.cube.environment;
}

it("gives Cube only the client's DuckLake reader, signing and readiness settings", async () => {
  const query = '{"measures":["orders.count"]}';
  const settings = await cubeSettings([
    "SNOWFLAKE_PRIVATE_KEY_BASE64=unused",
    "CUBEJS_DB_SNOWFLAKE_PRIVATE_KEY=unused",
    "CUBEJS_DB_TYPE=duckdb",
    "CUBEJS_DB_DUCKDB_EXTENSIONS=ducklake,postgres",
    "CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN=unused",
    "DIPPER_LAKE_VOLUME=sample_lake",
    "DIPPER_LAKE_NETWORK=sample_network",
    "PGHOST=sample-catalog",
    "PGPORT=5432",
    "PGDATABASE=lake",
    "PGUSER=reader",
    "PGPASSWORD='this-client=only'",
    `DIPPER_READY_QUERY='${query}'`,
  ]);
  expect(settings).toEqual({
    ...cubeDefaults,
    CUBEJS_API_SECRET: "signing",
    CUBEJS_DB_TYPE: "duckdb",
    CUBEJS_DB_DUCKDB_EXTENSIONS: "ducklake,postgres",
    PGHOST: "sample-catalog",
    PGPORT: "5432",
    PGDATABASE: "lake",
    PGUSER: "reader",
    PGPASSWORD: "this-client=only",
    DIPPER_READY_QUERY: query,
  });
});

it("keeps Snowflake's signing key with Cube and the web app's credentials out", async () => {
  const settings = await cubeSettings([
    "PGPASSWORD=unused",
    "CUBEJS_DB_TYPE=snowflake",
    "CUBEJS_DB_SNOWFLAKE_WAREHOUSE=reporting",
    "CUBEJS_DB_SNOWFLAKE_ROLE=reader",
    "SNOWFLAKE_PRIVATE_KEY_BASE64=Zml4dHVyZQ==",
  ]);
  expect(settings).toEqual({
    ...cubeDefaults,
    CUBEJS_API_SECRET: "signing",
    CUBEJS_DB_TYPE: "snowflake",
    CUBEJS_DB_SNOWFLAKE_WAREHOUSE: "reporting",
    CUBEJS_DB_SNOWFLAKE_ROLE: "reader",
    SNOWFLAKE_PRIVATE_KEY_BASE64: "Zml4dHVyZQ==",
  });
});

it("gives Cube only MotherDuck's reader, and no login of a lake left behind", async () => {
  const settings = await cubeSettings([
    "PGHOST=unused",
    "PGPASSWORD=unused",
    "SNOWFLAKE_PRIVATE_KEY_BASE64=unused",
    "CUBEJS_DB_TYPE=duckdb",
    "CUBEJS_DB_DUCKDB_EXTENSIONS=motherduck",
    "CUBEJS_DB_NAME=sample",
    "CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN=made-up-reader",
  ]);
  expect(settings).toEqual({
    ...cubeDefaults,
    CUBEJS_API_SECRET: "signing",
    CUBEJS_DB_TYPE: "duckdb",
    CUBEJS_DB_DUCKDB_EXTENSIONS: "motherduck",
    CUBEJS_DB_NAME: "sample",
    CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN: "made-up-reader",
  });
});
