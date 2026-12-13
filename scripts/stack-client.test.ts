// How the stack scripts choose a client folder, on a made-up second client in a temporary folder.
// Stand-in pnpm and docker commands log what `pnpm stack` would run, so nothing starts.
import { NODE } from "./test/node.ts";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmod,
  link,
  stat,
  symlink,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dirname, "..");
const CLIENT = join(ROOT, "stack/client.sh");
const POSTGRES = join(ROOT, "stack/postgres.compose.yaml");
const SET_PASSWORD = "docker compose run --rm --no-deps -T postgres bash -s";
/** This machine's short host name, as `hostname -s` gives it. */
const HOST = hostname().split(".")[0] ?? "";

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
    { mode: 0o600 },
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
    env: {
      PATH: `${bin}:/usr/bin:/bin:${resolve(NODE, "..")}`,
      HOME: home,
      DIPPER_ENV_FILE: repoEnv,
      ...env,
    },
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

/** Runs `true` through stack/client.sh, and returns how it ended and what it said on stderr. */
function attempt(env: Record<string, string>): { status: number | null; stderr: string } {
  const repoEnv = join(home, "repo.env");
  const { status, stderr } = spawnSync(CLIENT, ["true"], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
      PATH: `${bin}:/usr/bin:/bin:${resolve(NODE, "..")}`,
      HOME: home,
      DIPPER_ENV_FILE: repoEnv,
      ...env,
    },
  });
  return { status, stderr };
}

/** Runs `pnpm tunnel` for the client, with stand-ins for Tailscale and the web server. */
async function tunnel(): Promise<{ status: number | null; stderr: string }> {
  const stubs = {
    tailscale: [
      'echo "tailscale $*" >>"$HOME/ran.log"',
      '[[ $2 == status ]] && echo "{}"',
      "[[ $2 == --https=443 && -f $HOME/funnel-fails ]] && exit 3",
      "true",
    ].join("\n"),
    // The web server answers while it runs, as `serving` says, unless `node-fails` is there.
    node: [
      'echo "node $*" >>"$HOME/ran.log"',
      "[[ -f $HOME/node-fails ]] && exit 1",
      'echo $$ >"$HOME/serving"; sleep 3; rm -f "$HOME/serving"',
    ].join("\n"),
    curl: "[[ -f $HOME/serving ]]",
    // The process listening on the port: the web server, or another that took it first.
    lsof: 'cat "$HOME/other" "$HOME/serving" 2>/dev/null | head -n 1',
  };
  for (const [name, body] of Object.entries(stubs)) {
    await writeFile(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    await chmod(join(bin, name), 0o755);
  }
  const { status, stderr } = spawnSync(join(ROOT, "scripts/tunnel.sh"), [], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: home,
      DIPPER_ENV_FILE: join(home, "repo.env"),
      DIPPER_CLIENT_DIR: client,
      DIPPER_TUNNEL_URL: "https://tunnel.example.test",
    },
  });
  return { status, stderr };
}

const ranLog = async (): Promise<string[]> =>
  (await readFile(join(home, "ran.log"), "utf8").catch(() => "")).split("\n").filter(Boolean);

describe("stack/client.sh on the client's own machine", () => {
  it("runs a client on the machine its dipper.env names, in any case or with its domain", async () => {
    for (const host of [HOST, HOST.toUpperCase(), `${HOST}.example.test`]) {
      await writeFile(join(client, "dipper.env"), `DIPPER_VERSION=0.0.1\nDIPPER_HOST=${host}\n`);
      expect(attempt({ DIPPER_CLIENT_DIR: client })).toEqual({ status: 0, stderr: "" });
    }
  });

  it("refuses a client whose dipper.env names another machine, naming that machine", async () => {
    await writeFile(join(client, "dipper.env"), "DIPPER_VERSION=0.0.1\nDIPPER_HOST=elsewhere\n");
    const { status, stderr } = attempt({ DIPPER_CLIENT_DIR: client });
    expect(status).toBe(2);
    expect(stderr).toContain("beta-dipper runs on elsewhere");
    expect(stderr).toContain(`not on this machine, ${HOST}`);
    expect(stderr).toContain("DIPPER_HOST");
  });

  it("warns, and still runs, a client whose dipper.env names no machine", async () => {
    await writeFile(join(client, "dipper.env"), "DIPPER_VERSION=0.0.1\n");
    const pinned = attempt({ DIPPER_CLIENT_DIR: client });
    expect(pinned.status).toBe(0);
    expect(pinned.stderr).toMatch(/names no DIPPER_HOST.*DIPPER_HOST=/su);
    // A client made before dipper.env has none at all.
    await rm(join(client, "dipper.env"));
    expect(attempt({ DIPPER_CLIENT_DIR: client }).stderr).toMatch(/names no DIPPER_HOST/u);
  });

  it("keeps pnpm tunnel from turning Funnel on for a client pinned to another machine", async () => {
    await writeFile(join(client, "dipper.env"), "DIPPER_HOST=elsewhere\n");
    const { status, stderr } = await tunnel();
    expect(status).toBe(2);
    expect(stderr).toContain("beta-dipper runs on elsewhere");
    expect(await ranLog()).toEqual([]);
  });

  it("turns Funnel on only once the tunnel's own web server answers", async () => {
    const { status } = await tunnel();
    expect(status).toBe(0);
    expect(await ranLog()).toEqual([
      "tailscale funnel status --json",
      "pnpm --filter @dipper/ui build",
      "node packages/server/src/main.ts",
      "tailscale funnel --https=443 http://127.0.0.1:5174",
    ]);
  });

  it("keeps Funnel off when the tunnel's web server stops, or another serves its port", async () => {
    await writeFile(join(home, "node-fails"), "");
    const stopped = await tunnel();
    expect(stopped.status).toBe(1);
    expect(stopped.stderr).toMatch(/web server stopped/u);
    await rm(join(home, "node-fails"));
    await writeFile(join(home, "serving"), "");
    const taken = await tunnel();
    expect(taken.status).toBe(1);
    expect(taken.stderr).toMatch(/already serves port 5174/u);
    expect(await ranLog()).not.toContainEqual(expect.stringContaining("--https"));
  });

  it("keeps Funnel off when another process took the port before the tunnel's server", async () => {
    await writeFile(join(home, "other"), "1\n");
    const { status, stderr } = await tunnel();
    expect(status).toBe(1);
    expect(stderr).toMatch(/Process 1, not the tunnel's web server, serves port 5174/u);
    expect(await ranLog()).not.toContainEqual(expect.stringContaining("--https"));
  });

  it("fails as Funnel does", async () => {
    await writeFile(join(home, "funnel-fails"), "");
    expect((await tunnel()).status).toBe(3);
  });

  it("runs Acme, or a copy of it, on any machine without a word", async () => {
    expect(attempt({})).toEqual({ status: 0, stderr: "" });
    await writeFile(join(client, "client.yaml"), "version: 1\nclient: acme\n");
    await writeFile(join(client, "dipper.env"), "DIPPER_HOST=elsewhere\n");
    expect(attempt({ DIPPER_CLIENT_DIR: client })).toEqual({ status: 0, stderr: "" });
  });
});

describe("stack/client.sh", () => {
  it("chooses Acme with no folder named, as before", () => {
    const set = settings();
    expect(set.get("DIPPER_REPO")).toBe(join(home, ".dipper/acme/repo"));
    expect(set.get("DIPPER_DATA_DIR")).toBe(join(home, ".dipper/acme"));
    expect(set.get("DIPPER_CUBE_SECRET")).toBe("local-dev-only");
    expect(set.get("DIPPER_CUBE_URL")).toBe("http://localhost:4000/cubejs-api/v1");
    expect(set.get("COMPOSE_FILE")).toBe(
      `${ROOT}/compose.yaml:${ROOT}/stack/acme.compose.yaml:${POSTGRES}`,
    );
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
      { mode: 0o600 },
    );
    const set = settings({ DIPPER_CLIENT_DIR: client });
    expect(set.get("COMPOSE_PROJECT_NAME")).toBe("dipper-beta-dipper");
    expect(set.get("DIPPER_CUBE_PORT")).toBe("4003");
    expect(set.get("DIPPER_CUBE_URL")).toBe("http://localhost:4003/cubejs-api/v1");
    expect(set.get("DIPPER_OUTBOUND_PROXY_URL")).toBe("http://127.0.0.1:4753");
    expect(set.get("DIPPER_AUTH_DATABASE_URL")).toBe("postgres://dipper@127.0.0.1:5435/dipper");
  });

  it("keeps a client's stack running after the machine restarts, and Acme's stopped", async () => {
    expect(settings({ DIPPER_CLIENT_DIR: client }).get("DIPPER_RESTART")).toBe("unless-stopped");
    expect(settings().has("DIPPER_RESTART")).toBe(false);
    await writeFile(join(client, "client.yaml"), "version: 1\nclient: acme\n");
    expect(settings({ DIPPER_CLIENT_DIR: client }).has("DIPPER_RESTART")).toBe(false);
    const compose = await readFile(join(ROOT, "compose.yaml"), "utf8");
    for (const service of ["smokescreen", "postgres", "cube"]) {
      const block = compose.split(new RegExp(`^  ${service}:$`, "mu"))[1]?.split(/^ {2}\S/mu)[0];
      expect(block).toContain("restart: ${DIPPER_RESTART:-no}\n");
    }
  });

  it("uses a named folder in place, with its own data folder and its .env's secret", () => {
    const set = settings({ DIPPER_CLIENT_DIR: client });
    expect(set.get("DIPPER_CLIENT_DIR")).toBe(client);
    expect(set.get("DIPPER_REPO")).toBe(client);
    expect(set.get("DIPPER_DATA_DIR")).toBe(join(home, ".dipper/clients/beta-dipper"));
    expect(set.get("DIPPER_CUBE_SECRET")).toBe("made-up");
    expect(set.get("COMPOSE_FILE")).toBe(`${ROOT}/compose.yaml:${POSTGRES}`);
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
    expect(set.get("COMPOSE_FILE")).toBe(
      `${ROOT}/compose.yaml:${ROOT}/stack/lake.compose.yaml:${POSTGRES}`,
    );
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
    await writeFile(join(home, "repo.env"), "DIPPER_AUTH_SECRET=repo\nDIPPER_CLIENT=from-repo\n", {
      mode: 0o600,
    });
    const set = settings({ DIPPER_CLIENT_DIR: client, DIPPER_DATA_DIR: "/shell" });
    expect(set.get("DIPPER_AUTH_SECRET")).toBe("client");
    expect(set.get("DIPPER_CLIENT")).toBe("from-repo");
    expect(set.get("DIPPER_DATA_DIR")).toBe("/shell");
  });

  it("refuses to load a client login readable by another account", async () => {
    await chmod(join(client, ".env"), 0o640);
    const message = failure({ DIPPER_CLIENT_DIR: client });
    expect(message).toContain("0600");
    expect(message).not.toContain("made-up");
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
  it("loads Acme's lake and repo before starting the stack, then builds the sandbox image", async () => {
    run([join(ROOT, "stack/up.sh")]);
    expect(await ranLog()).toEqual([
      "pnpm acme",
      "pnpm acme:repo",
      "docker compose stop postgres",
      SET_PASSWORD,
      "docker compose up -d --wait --force-recreate --build",
      "docker build --quiet --tag dipper-sandbox:local --file stack/sandbox/Dockerfile .",
    ]);
  });

  it("keeps a stable, private Postgres password out of process settings, output and Docker arguments", async () => {
    const env = { DIPPER_CLIENT_DIR: client };
    const up = [join(ROOT, "stack/up.sh")];
    const password = join(home, ".dipper/postgres/dipper-beta-dipper");
    const first = run(up, env);
    const value = (await readFile(password, "utf8")).trim();
    expect(/^[a-f0-9]{64}$/u.test(value)).toBe(true);
    expect((await stat(password)).mode & 0o777).toBe(0o600);
    expect((await stat(join(home, ".dipper/postgres"))).mode & 0o777).toBe(0o700);
    const set = settings(env);
    expect(set.get("DIPPER_AUTH_DATABASE_PASSWORD_FILE")).toBe(password);
    expect(set.get("DIPPER_AUTH_DATABASE_URL")).toBe("postgres://dipper@127.0.0.1:5435/dipper");
    const second = run(up, env);
    expect((await readFile(password, "utf8")).trim() === value).toBe(true);
    for (const text of [first, second, ...(await ranLog()), ...set.values()]) {
      expect(text.includes(value)).toBe(false);
    }
    run(up);
    expect((await readFile(join(home, ".dipper/postgres/dipper"), "utf8")).trim() === value).toBe(
      false,
    );
  });

  it("refuses an unexpected password file before starting any service", async () => {
    await mkdir(join(home, ".dipper/postgres"), { recursive: true, mode: 0o700 });
    const elsewhere = join(home, "elsewhere");
    await writeFile(elsewhere, "untouched");
    await symlink(elsewhere, join(home, ".dipper/postgres/dipper-beta-dipper"));
    expect(() => run([join(ROOT, "stack/up.sh")], { DIPPER_CLIENT_DIR: client })).toThrow();
    expect(await readFile(elsewhere, "utf8")).toBe("untouched");
    expect(await readdir(home)).not.toContain("ran.log");
  });

  it("does not start a network listener if the offline password upgrade fails", async () => {
    await writeFile(
      join(bin, "docker"),
      ["#!/usr/bin/env bash", 'echo "docker $*" >>"$HOME/ran.log"', "[[ $2 != run ]]", ""].join(
        "\n",
      ),
    );
    expect(() => run([join(ROOT, "stack/up.sh")], { DIPPER_CLIENT_DIR: client })).toThrow();
    expect(await ranLog()).toEqual(["docker compose stop postgres", SET_PASSWORD]);
  });

  it("keeps an explicitly configured external sign-in database for local Acme", () => {
    const url = "postgres://custom@elsewhere:5432/auth";
    const set = settings({ DIPPER_AUTH_DATABASE_URL: url });
    expect(set.get("DIPPER_AUTH_DATABASE_URL")).toBe(url);
    expect(set.has("DIPPER_AUTH_DATABASE_PASSWORD_FILE")).toBe(false);
    expect(set.has("DIPPER_STACK_PASSWORD_FILE")).toBe(true);
  });

  it("starts another client's stack without copying or writing to its folder", async () => {
    const before = (await readdir(client, { recursive: true })).sort();
    run([join(ROOT, "stack/up.sh")], { DIPPER_CLIENT_DIR: client });
    expect(await ranLog()).toEqual([
      "docker compose stop postgres",
      SET_PASSWORD,
      "docker compose up -d --wait --force-recreate --build",
      "docker build --quiet --tag dipper-sandbox:local --file stack/sandbox/Dockerfile .",
    ]);
    expect((await readdir(client, { recursive: true })).sort()).toEqual(before);
  });
});

function bucketSettings(reader: string) {
  return {
    DIPPER_CLIENT_DIR: client,
    DIPPER_LAKE_NETWORK: "catalog",
    DIPPER_LAKE_READER_SETTINGS_HOST_PATH: reader,
    DUCKLAKE_DATA_PATH: "s3://fixture/data/",
    DIPPER_READY_QUERY: '{"measures":["Orders.count"]}',
  };
}

it("keeps the bucket credential file private and outside the client checkout", async () => {
  const reader = join(home, "reader.json");
  await writeFile(reader, "synthetic reader value", { mode: 0o600 });
  const options = bucketSettings(reader);
  for (const mode of [0o644, 0o660, 0o602]) {
    await chmod(reader, mode);
    const refused = attempt(options);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("DIPPER_LAKE_READER_SETTINGS_HOST_PATH");
    expect(refused.stderr).not.toContain("synthetic reader value");
  }
  await chmod(reader, 0o640);
  expect(attempt(options).status).toBe(0);
  const local = join(client, "reader.json");
  await writeFile(local, "untracked", { mode: 0o600 });
  expect(attempt(bucketSettings(local)).status).toBe(2);
  const alias = join(home, "alias");
  await symlink(client, alias);
  expect(attempt(bucketSettings(join(alias, "reader.json"))).status).toBe(2);
});

it("refuses linked bucket reader settings without changing the file", async () => {
  const reader = join(home, "reader.json");
  await writeFile(reader, "unchanged", { mode: 0o600 });
  const alias = join(home, "alias.json");
  await symlink(reader, alias);
  expect(attempt(bucketSettings(alias)).status).toBe(2);
  await link(reader, join(home, "linked.json"));
  expect(attempt(bucketSettings(reader)).status).toBe(2);
  expect(await readFile(reader, "utf8")).toBe("unchanged");
});

it("selects a bucket reader on the catalog network without a data volume", async () => {
  const reader = join(home, "reader.json");
  await writeFile(reader, "{}", { mode: 0o000 });
  // A rootful Docker engine can mount a reader file that the host CLI cannot open.
  const bucket = bucketSettings(reader);
  const selected = settings(bucket);
  expect(selected.get("CUBEJS_DB_TYPE")).toBe("duckdb");
  expect(selected.get("CUBEJS_DB_DUCKDB_EXTENSIONS")).toBe("ducklake,postgres,httpfs");
  expect(selected.get("COMPOSE_FILE")).toBe(
    `${ROOT}/compose.yaml:${ROOT}/stack/lake-bucket.compose.yaml:${POSTGRES}`,
  );
  expect(attempt({ ...bucket, DIPPER_LAKE_VOLUME: "volume" }).status).toBe(2);
  expect(attempt({ ...bucket, DIPPER_READY_QUERY: "" }).status).toBe(2);
  expect(attempt({ ...bucket, CUBEJS_DB_TYPE: "snowflake" }).status).toBe(2);
});

it("keeps Snowflake on the base stack and rejects a lake volume", () => {
  const snowflake = { DIPPER_CLIENT_DIR: client, CUBEJS_DB_TYPE: "snowflake" };
  expect(settings(snowflake).get("COMPOSE_FILE")).toBe(`${ROOT}/compose.yaml:${POSTGRES}`);
  expect(
    attempt({ ...snowflake, DIPPER_LAKE_VOLUME: "lake", DIPPER_LAKE_NETWORK: "catalog" }).status,
  ).toBe(2);
});
