// What `pnpm client:restart` runs, on a made-up client in a temporary folder. Stand-in pnpm,
// docker, curl, lsof, and Pipelines commands log what would run, so nothing starts.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const RESTART = join(ROOT, "stack/restart.sh");
const RUNNING = '{"data":{"runsOrError":{"results":[{"runId":"r1","jobName":"shopify_orders"}]}}}';
const IDLE = '{"data":{"runsOrError":{"results":[]}}}';

let home: string;
let client: string;
let bin: string;
let pipelines: string;

async function stub(path: string, body: string): Promise<void> {
  await writeFile(path, `#!/usr/bin/env bash\n${body}\n`);
  await chmod(path, 0o755);
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "dipper-restart-")));
  client = join(home, "Beta Dipper");
  bin = join(home, "bin");
  pipelines = join(home, "pipelines");
  await mkdir(join(client, "model"), { recursive: true });
  await writeFile(join(client, "cube.js"), "module.exports = {};\n");
  await writeFile(join(client, ".gitignore"), ".env\n");
  await writeFile(
    join(client, ".env"),
    "CUBEJS_API_SECRET=made-up\nDIPPER_PORT_OFFSET=3\nDIPPER_DAGSTER_URL=http://dagster.test\n",
  );
  execFileSync("git", ["init", "--quiet", client]);
  await mkdir(join(home, ".dipper/clients/Beta Dipper/pipelines"), { recursive: true });
  await writeFile(join(home, ".dipper/clients/Beta Dipper/pipelines/pipelines.env"), "");
  await mkdir(join(pipelines, "scripts"), { recursive: true });
  await stub(
    join(pipelines, "scripts/platform"),
    'echo "platform $* CLIENT_DIR=$CLIENT_DIR ANALYTICS_PROJECT=$ANALYTICS_PROJECT ANALYTICS_ENV_FILE=$ANALYTICS_ENV_FILE" >>"$HOME/ran.log"',
  );
  await writeFile(join(client, "toolkit.env"), "TOOLKIT_VERSION=1.0.0\n");
  await writeFile(join(client, "client.yaml"), "warehouse: ducklake\n");
  await writeFile(join(pipelines, "contract.json"), "release contract");
  await writeFile(join(pipelines, "scripts/run_context.py"), "");
  await writeFile(join(pipelines, "VERSION"), "1.0.0\n");
  await mkdir(join(pipelines, "deploy/compose"), { recursive: true });
  await writeFile(join(pipelines, "deploy/compose/release.yaml"), "services: {}\n");
  execFileSync("git", ["init", "--quiet", pipelines]);
  execFileSync("git", ["-C", pipelines, "add", "."]);
  execFileSync("git", [
    "-C",
    pipelines,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "Release",
  ]);
  const rev = execFileSync("git", ["-C", pipelines, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  await writeFile(join(pipelines, "contract.json"), "unreleased contract");
  await mkdir(bin);
  await stub(
    join(bin, "docker"),
    `if [[ $1 == ps ]]; then echo running; elif [[ $1 == port ]]; then echo 127.0.0.1:3333; elif [[ $1 == image ]]; then echo ${rev}; elif [[ "$*" == *"config --images"* ]]; then echo beta-transformations:1.0.0; else echo "docker $*" >>"$HOME/ran.log"; if [[ -f $HOME/after-build.json ]]; then cp "$HOME/after-build.json" "$HOME/runs.json"; fi; fi`,
  );
  await stub(
    join(bin, "python3"),
    'echo "up $* $INGESTION_IMAGE $TRANSFORMATIONS_IMAGE CLIENT_DIR=$CLIENT_DIR CLIENT_REPO_HOST_DIR=$CLIENT_REPO_HOST_DIR" >>"$HOME/ran.log"',
  );
  await stub(
    join(bin, "pnpm"),
    'echo "pnpm $* DIPPER_CLIENT_DIR=$DIPPER_CLIENT_DIR $(cat "$DIPPER_PIPELINES_CONTRACT")" >>"$HOME/ran.log"; if [[ $1 == web:chat ]]; then echo $$ >"$HOME/listener"; sleep 4; fi',
  );
  await stub(join(bin, "lsof"), '[[ -s $HOME/listener ]] && cat "$HOME/listener"');
  // Dagster's answer is the file runs.json; any other address answers as if the web app is up.
  await stub(
    join(bin, "curl"),
    'for a in "$@"; do if [[ $a == */graphql ]]; then [[ $a == http://127.0.0.1:3333/graphql ]] || exit 22; exec cat "$HOME/runs.json"; fi; done; exit 0',
  );
  await writeFile(join(home, "runs.json"), IDLE);
});

function restart(args: readonly string[]): string {
  return execFileSync(RESTART, args, {
    cwd: home,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: home,
      DIPPER_ENV_FILE: join(home, "repo.env"),
      DIPPER_PIPELINES_DIR: pipelines,
    },
  });
}

function failure(args: readonly string[]): string {
  try {
    restart(args);
  } catch (error) {
    if (error instanceof Error && "stderr" in error) {
      return String(error.stderr);
    }
    throw error;
  }
  throw new Error("stack/restart.sh ran");
}

const ranLog = async () => {
  const text = await readFile(join(home, "ran.log"), "utf8").catch(() => "");
  return text.trim().split("\n").filter(Boolean);
};

describe("pnpm client:restart", () => {
  it("restarts the client's Pipelines, then its Dipper stack, then the web app", async () => {
    const out = restart([client]);
    await vi.waitFor(async () => {
      expect(await ranLog()).toHaveLength(4);
    });
    const env = join(home, ".dipper/clients/Beta Dipper/pipelines/pipelines.env");
    const ran = await ranLog();
    expect(ran).toEqual([
      expect.stringContaining("build transformations-check"),
      expect.stringMatching(
        new RegExp(`--env-file ${env} .*release.yaml .*up --no-build .*analytics-ingestion:1.0.0 `),
      ),
      `pnpm stack DIPPER_CLIENT_DIR=${client} release contract`,
      `pnpm web:chat --fixed-port DIPPER_CLIENT_DIR=${client} release contract`,
    ]);
    expect(ran[1]).toContain(`CLIENT_DIR=${client} CLIENT_REPO_HOST_DIR=${client}`);
    expect(out).toContain("http://127.0.0.1:5173");
    expect(out).toContain(join(home, ".dipper/clients/Beta Dipper/web.log"));
  });

  it("refuses while a load is queued or running, since a restart stops it", async () => {
    await writeFile(join(home, "runs.json"), RUNNING);
    expect(failure([client])).toMatch(/shopify_orders/);
    expect(await ranLog()).toEqual([]);
  });

  it("checks again when a load enters the queue during the build", async () => {
    await writeFile(join(home, "after-build.json"), RUNNING);
    expect(failure([client])).toMatch(/shopify_orders/);
    expect(await ranLog()).toEqual([expect.stringContaining("build transformations-check")]);
  });

  it("refuses an unknown queue state", async () => {
    await writeFile(join(home, "runs.json"), '{"errors":[{}]}');
    expect(failure([client])).toMatch(/verify/i);
    expect(await ranLog()).toEqual([]);
  });

  it("does not replace an untracked listener", async () => {
    await writeFile(join(home, "listener"), "987654321");
    expect(failure([client])).toMatch(/port 5173/i);
    expect(await ranLog()).not.toContainEqual(expect.stringContaining("up --"));
  });

  it("refuses a client without Pipelines settings, or a name with no folder", async () => {
    await rm(join(home, ".dipper/clients/Beta Dipper/pipelines/pipelines.env"));
    expect(failure([client])).toMatch(/pipelines\.env/);
    expect(failure(["no-such-client"])).toMatch(/clients\/no-such-client/);
    expect(failure([])).toMatch(/Usage/);
    expect(await ranLog()).toEqual([]);
  });
});
