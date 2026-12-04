// How the stack scripts choose a client folder, on a made-up second client in a temporary folder.
// Stand-in pnpm and docker commands log what `pnpm stack` would run, so nothing starts.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const CLIENT = join(ROOT, "stack/client.sh");

let home: string;
let client: string;
let bin: string;

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "dipper-client-")));
  client = join(home, "beta-dipper");
  bin = join(home, "bin");
  await mkdir(join(client, "model"), { recursive: true });
  await writeFile(join(client, "cube.js"), "module.exports = {};\n");
  await writeFile(join(client, ".gitignore"), ".env\n");
  await writeFile(
    join(client, ".env"),
    ["CUBEJS_API_SECRET=made-up", "DIPPER_AUTH_SECRET=client", "DIPPER_PORT_OFFSET=3", ""].join(
      "\n",
    ),
  );
  execFileSync("git", ["init", "--quiet", client]);
  await mkdir(bin);
  for (const name of ["pnpm", "docker"]) {
    const stub = join(bin, name);
    await writeFile(stub, `#!/usr/bin/env bash\necho "${name} $*" >>"$HOME/ran.log"\n`);
    await chmod(stub, 0o755);
  }
});

/** Runs a command through stack/client.sh with only the given settings, and this repo's .env replaced. */
function run(command: readonly string[], env: Record<string, string> = {}): string {
  const repoEnv = join(home, "repo.env");
  return execFileSync(CLIENT, command, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, DIPPER_ENV_FILE: repoEnv, ...env },
  });
}

/** The settings stack/client.sh hands its command. */
function settings(env: Record<string, string> = {}): Map<string, string> {
  const lines = run(["env"], env).trim().split("\n");
  return new Map(
    lines.map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
}

function failure(env: Record<string, string>): string {
  try {
    run(["true"], env);
  } catch (error) {
    if (error instanceof Error && "stderr" in error) {
      return String(error.stderr);
    }
    throw error;
  }
  throw new Error("stack/client.sh ran");
}

describe("stack/client.sh", () => {
  it("chooses Acme with no folder named, as before", () => {
    const set = settings();
    expect(set.get("DIPPER_REPO")).toBe(join(home, ".dipper/acme/repo"));
    expect(set.get("DIPPER_DATA_DIR")).toBe(join(home, ".dipper/acme"));
    expect(set.get("DIPPER_CUBE_SECRET")).toBe("local-dev-only");
    expect(set.get("DIPPER_CUBE_URL")).toBe("http://localhost:4000/cubejs-api/v1");
    expect(set.get("COMPOSE_FILE")).toBe(`${ROOT}/compose.yaml:${ROOT}/stack/acme.compose.yaml`);
    // What warehouse.get reads to call Acme's warehouse a lake.
    expect(set.get("CUBEJS_DB_TYPE")).toBe("duckdb");
    expect(set.get("CUBEJS_DB_DUCKDB_EXTENSIONS")).toBe("ducklake");
    expect(set.get("COMPOSE_PROJECT_NAME")).toBe("dipper");
    expect(set.get("DIPPER_OUTBOUND_PROXY_URL")).toBe("http://127.0.0.1:4750");
    expect(set.has("DIPPER_CLIENT_DIR")).toBe(false);
  });

  it("gives a named folder its own stack, on its own ports, beside Acme's", async () => {
    await writeFile(
      join(home, "repo.env"),
      "DIPPER_AUTH_DATABASE_URL=postgres://dipper:local-dev-only@127.0.0.1:5432/dipper\n",
    );
    const set = settings({ DIPPER_CLIENT_DIR: client });
    expect(set.get("COMPOSE_PROJECT_NAME")).toBe("dipper-beta-dipper");
    expect(set.get("DIPPER_CUBE_PORT")).toBe("4003");
    expect(set.get("DIPPER_CUBE_URL")).toBe("http://localhost:4003/cubejs-api/v1");
    expect(set.get("DIPPER_OUTBOUND_PROXY_URL")).toBe("http://127.0.0.1:4753");
    expect(set.get("DIPPER_AUTH_DATABASE_URL")).toBe(
      "postgres://dipper:local-dev-only@127.0.0.1:5435/dipper",
    );
  });

  it("uses a named folder in place, with its own data folder and its .env's secret", () => {
    const set = settings({ DIPPER_CLIENT_DIR: client });
    expect(set.get("DIPPER_CLIENT_DIR")).toBe(client);
    expect(set.get("DIPPER_REPO")).toBe(client);
    expect(set.get("DIPPER_DATA_DIR")).toBe(join(home, ".dipper/clients/beta-dipper"));
    expect(set.get("DIPPER_CUBE_SECRET")).toBe("made-up");
    expect(set.get("COMPOSE_FILE")).toBe(`${ROOT}/compose.yaml`);
  });

  it("adds the lake overlay when the client's .env names a lake loaded by another stack", async () => {
    await writeFile(
      join(client, ".env"),
      [
        "CUBEJS_API_SECRET=made-up",
        "DIPPER_PORT_OFFSET=3",
        "DIPPER_LAKE_VOLUME=analytics-sample-shop_lake",
        "DIPPER_LAKE_NETWORK=analytics-sample-shop_network",
        "",
      ].join("\n"),
    );
    const set = settings({ DIPPER_CLIENT_DIR: client });
    expect(set.get("COMPOSE_FILE")).toBe(`${ROOT}/compose.yaml:${ROOT}/stack/lake.compose.yaml`);
    expect(set.get("DIPPER_LAKE_VOLUME")).toBe("analytics-sample-shop_lake");
    expect(set.get("DIPPER_LAKE_NETWORK")).toBe("analytics-sample-shop_network");
  });

  it("refuses a lake named by its volume or its network alone", async () => {
    for (const line of ["DIPPER_LAKE_VOLUME=analytics-sample-shop_lake", "DIPPER_LAKE_NETWORK=x"]) {
      await writeFile(
        join(client, ".env"),
        `CUBEJS_API_SECRET=made-up\nDIPPER_PORT_OFFSET=3\n${line}\n`,
      );
      expect(failure({ DIPPER_CLIENT_DIR: client })).toMatch(
        /Set both DIPPER_LAKE_VOLUME and DIPPER_LAKE_NETWORK/,
      );
    }
  });

  it("lets the client's .env win over this repo's, and the shell win over both", async () => {
    await writeFile(join(home, "repo.env"), "DIPPER_AUTH_SECRET=repo\nDIPPER_CLIENT=from-repo\n");
    const set = settings({ DIPPER_CLIENT_DIR: client, DIPPER_DATA_DIR: "/shell" });
    expect(set.get("DIPPER_AUTH_SECRET")).toBe("client");
    expect(set.get("DIPPER_CLIENT")).toBe("from-repo");
    expect(set.get("DIPPER_DATA_DIR")).toBe("/shell");
  });

  it("refuses a client .env that its git repo doesn't ignore", async () => {
    await writeFile(join(client, ".gitignore"), "");
    expect(failure({ DIPPER_CLIENT_DIR: client })).toMatch(/must be ignored/);
  });

  it("refuses a folder that isn't a client repo, or has no Cube secret", async () => {
    expect(failure({ DIPPER_CLIENT_DIR: join(home, "missing") })).toMatch(/not a folder/);
    expect(failure({ DIPPER_CLIENT_DIR: home })).toMatch(/needs a cube.js/);
    await writeFile(join(client, ".env"), "CUBEJS_DB_TYPE=duckdb\n");
    expect(failure({ DIPPER_CLIENT_DIR: client })).toMatch(/Set CUBEJS_API_SECRET/);
  });

  it("refuses a client folder without its own port offset", async () => {
    for (const offset of ["", "0", "100", "two"]) {
      await writeFile(
        join(client, ".env"),
        `CUBEJS_API_SECRET=made-up\nDIPPER_PORT_OFFSET=${offset}\n`,
      );
      expect(failure({ DIPPER_CLIENT_DIR: client })).toMatch(/Set DIPPER_PORT_OFFSET/);
    }
  });
});

describe("pnpm stack", () => {
  const ranLog = async () => (await readFile(join(home, "ran.log"), "utf8")).trim().split("\n");

  it("loads Acme's lake and repo before starting the stack, then builds the sandbox image", async () => {
    run([join(ROOT, "stack/up.sh")]);
    expect(await ranLog()).toEqual([
      "pnpm acme",
      "pnpm acme:repo",
      "docker compose up -d --wait --force-recreate --build",
      "docker build --quiet --tag dipper-sandbox:local --file stack/sandbox/Dockerfile .",
    ]);
  });

  it("starts another client's stack without copying or writing to its folder", async () => {
    const before = await readdir(client, { recursive: true });
    run([join(ROOT, "stack/up.sh")], { DIPPER_CLIENT_DIR: client });
    expect(await ranLog()).toEqual([
      "docker compose up -d --wait --force-recreate --build",
      "docker build --quiet --tag dipper-sandbox:local --file stack/sandbox/Dockerfile .",
    ]);
    expect(await readdir(client, { recursive: true })).toEqual(before);
  });
});
