// What `pnpm client:restart` runs, on a made-up client in a temporary folder. Stand-in pnpm,
// docker, curl, lsof, and Pipelines commands log what would run, so nothing starts. The script runs
// from a temporary copy of this repo, tagged v1.2.0 with a later commit on top, so the release
// checkout it makes under ~/.dipper/releases stays out of this repo.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { hostname, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { eventually } from "./test/eventually.ts";
import { NODE } from "./test/node.ts";

const ROOT = resolve(import.meta.dirname, "..");
const RUNNING = '{"data":{"runsOrError":{"results":[{"runId":"r1","jobName":"shopify_orders"}]}}}';
const IDLE = '{"data":{"runsOrError":{"results":[]}}}';
/** This machine's short host name, as `hostname -s` gives it. */
const HOST = hostname().split(".")[0] ?? "";

let home: string;
let client: string;
let bin: string;
let pipelines: string;
let dipper: string;
let tagged: string;

const AS_TEST = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];

function gitIn(dir: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", dir, ...AS_TEST, ...args], { encoding: "utf8" }).trim();
}

/** A copy of the scripts `pnpm client:restart` runs, as a repo with release v1.2.0 and a later commit. */
async function dipperRepo(): Promise<void> {
  await mkdir(join(dipper, "stack"), { recursive: true });
  for (const file of [
    "restart.sh",
    "client.sh",
    "env.sh",
    "private-settings.sh",
    "host.sh",
    "web-service.sh",
    "prepare-web-release.sh",
    "check-web-build.sh",
  ]) {
    await copyFile(join(ROOT, "stack", file), join(dipper, "stack", file));
  }
  await mkdir(join(dipper, "packages/core/src"), { recursive: true });
  await copyFile(
    join(ROOT, "packages/core/src/version.ts"),
    join(dipper, "packages/core/src/version.ts"),
  );
  await writeFile(join(dipper, ".gitignore"), "dist/\n");
  await writeFile(join(dipper, "VERSION"), "1.2.0\n");
  execFileSync("git", ["init", "--quiet", dipper]);
  gitIn(dipper, ["add", "."]);
  gitIn(dipper, ["commit", "-qm", "Release 1.2.0"]);
  gitIn(dipper, ["tag", "--annotate", "v1.2.0", "--message", "Dipper 1.2.0"]);
  tagged = gitIn(dipper, ["rev-parse", "HEAD"]);
  await writeFile(join(dipper, "unreleased.txt"), "newer than 1.2.0\n");
  gitIn(dipper, ["add", "."]);
  gitIn(dipper, ["commit", "-qm", "Unreleased work"]);
}

async function stub(path: string, body: string): Promise<void> {
  await writeFile(path, `#!/usr/bin/env bash\n${body}\n`);
  await chmod(path, 0o755);
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "dipper-restart-")));
  client = join(home, "Beta Dipper");
  bin = join(home, "bin");
  pipelines = join(home, "pipelines");
  dipper = join(home, "dipper");
  await dipperRepo();
  await mkdir(join(client, "model"), { recursive: true });
  await writeFile(join(client, "cube.js"), "module.exports = {};\n");
  await writeFile(join(client, ".gitignore"), ".env\n");
  await writeFile(
    join(client, ".env"),
    "CUBEJS_API_SECRET=made-up\nDIPPER_PORT_OFFSET=3\nDIPPER_DAGSTER_URL=http://dagster.test\n",
    { mode: 0o600 },
  );
  execFileSync("git", ["init", "--quiet", client]);
  await mkdir(join(home, ".dipper/clients/Beta Dipper/pipelines"), { recursive: true });
  await writeFile(join(home, ".dipper/clients/Beta Dipper/pipelines/pipelines.env"), "", {
    mode: 0o600,
  });
  await mkdir(join(pipelines, "scripts"), { recursive: true });
  await stub(
    join(pipelines, "scripts/platform"),
    'echo "platform $* CLIENT_DIR=$CLIENT_DIR ANALYTICS_PROJECT=$ANALYTICS_PROJECT ANALYTICS_ENV_FILE=$ANALYTICS_ENV_FILE" >>"$HOME/ran.log"',
  );
  await writeFile(join(client, "toolkit.env"), "TOOLKIT_VERSION=1.0.0\n");
  await writeFile(
    join(client, "dipper.env"),
    `# The pin.\nDIPPER_VERSION=1.2.0\nDIPPER_HOST=${HOST}\n`,
  );
  await writeFile(join(client, "client.yaml"), "warehouse: ducklake\n");
  await writeFile(join(pipelines, "contract.json"), "release contract");
  await writeFile(join(pipelines, "scripts/run_context.py"), "");
  await writeFile(join(pipelines, "VERSION"), "1.0.0\n");
  await writeFile(join(pipelines, "CHANGELOG.md"), "## Unreleased\n\n## 1.0.0\n");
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
    `echo "pnpm $* in $PWD DIPPER_CLIENT_DIR=$DIPPER_CLIENT_DIR $(cat "$DIPPER_PIPELINES_CONTRACT") $DIPPER_ENV_FILE $DIPPER_SANDBOX_IMAGE" >>"$HOME/ran.log"
if [[ "$*" == "--filter @dipper/ui build" ]]; then
  mkdir -p packages/ui/dist/assets packages/ui/dist/.vite
  echo '{"index.html":{"file":"assets/index.js","isEntry":true},"data.ts":{"file":"assets/data.js"}}' > packages/ui/dist/.vite/manifest.json
  echo route > packages/ui/dist/assets/data.js
  echo app > packages/ui/dist/assets/index.js
  echo '<script src="/assets/index.js"></script>' > packages/ui/dist/index.html
  echo mcp > packages/ui/dist/view.html
fi
if [[ $1 == web:chat ]]; then echo $$ >"$HOME/listener"; sleep 4; fi`,
  );
  await stub(
    join(bin, "node"),
    `if [[ -d $HOME/dipper/packages/ui ]]; then exec "${NODE}" "$@"; fi; echo ready >&3; exec sleep 20`,
  );
  await stub(join(bin, "lsof"), '[[ -s $HOME/listener ]] && cat "$HOME/listener"');
  // Dagster's answer is the file runs.json; any other address answers as if the web app is up.
  await stub(
    join(bin, "curl"),
    'for a in "$@"; do if [[ $a == */graphql ]]; then [[ $a == http://127.0.0.1:3333/graphql ]] || exit 22; exec cat "$HOME/runs.json"; fi; done; exit 0',
  );
  await writeFile(join(home, "runs.json"), IDLE);
});

function restart(args: readonly string[], env: Readonly<Record<string, string>> = {}): string {
  return execFileSync(join(dipper, "stack/restart.sh"), args, {
    cwd: home,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: home,
      DIPPER_PIPELINES_DIR: pipelines,
      // Where the stand-in systemd service's process keeps its environment, as Linux's /proc does.
      DIPPER_PROC_DIR: join(home, "proc"),
      ...env,
    },
  });
}

function failure(args: readonly string[], env: Readonly<Record<string, string>> = {}): string {
  try {
    restart(args, env);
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
  it("restarts the client's Pipelines, then its pinned Dipper release, then the web app", async () => {
    const data = join(home, ".dipper/clients/Beta Dipper");
    const log = join(data, "web.log");
    await writeFile(log, "earlier log");
    await chmod(log, 0o644);
    const out = restart([client]);
    expect((await stat(log)).mode & 0o777).toBe(0o600);
    expect((await stat(join(data, "web.listener"))).mode & 0o777).toBe(0o600);
    await eventually(async () => {
      expect(await ranLog()).toHaveLength(6);
    });
    const env = join(home, ".dipper/clients/Beta Dipper/pipelines/pipelines.env");
    const release = join(home, ".dipper/releases/1.2.0");
    // The release runs with this checkout's .env, and a sandbox image of its own.
    const settings = `release contract ${join(dipper, ".env")} dipper-sandbox:1.2.0`;
    const ran = await ranLog();
    expect(ran).toEqual<unknown>([
      `pnpm install --frozen-lockfile in ${release} DIPPER_CLIENT_DIR=${client} ${settings}`,
      expect.stringContaining("pnpm --filter @dipper/ui build"),
      expect.stringContaining("build transformations-check"),
      expect.stringMatching(
        new RegExp(`--env-file ${env} .*release.yaml .*up --no-build .*analytics-ingestion:1.0.0 `),
      ),
      `pnpm stack in ${release} DIPPER_CLIENT_DIR=${client} ${settings}`,
      `pnpm web:chat --built --fixed-port in ${release} DIPPER_CLIENT_DIR=${client} ${settings}`,
    ]);
    expect(ran[3]).toContain(`CLIENT_DIR=${client} CLIENT_REPO_HOST_DIR=${client}`);
    // The release is the tagged commit, not what the checkout has now.
    expect(gitIn(release, ["rev-parse", "HEAD"])).toBe(tagged);
    expect(existsSync(join(release, "unreleased.txt"))).toBe(false);
    expect(out).toContain("Dipper 1.2.0");
    expect(out).toContain("http://127.0.0.1:5173");
    expect(out).toContain(join(home, ".dipper/clients/Beta Dipper/web.log"));
  });

  it("builds the optional Cube reader for a release that ships it when Cargo is installed", async () => {
    await stub(join(bin, "cargo"), "exit 0");
    await mkdir(join(dipper, "packages/core/native"), { recursive: true });
    await writeFile(join(dipper, "packages/core/native/Cargo.toml"), "");
    await writeFile(join(dipper, "VERSION"), "1.3.0\n");
    gitIn(dipper, ["add", "packages", "VERSION"]);
    gitIn(dipper, ["commit", "-qm", "Add the native reader"]);
    gitIn(dipper, ["tag", "--annotate", "v1.3.0", "--message", "Dipper 1.3.0"]);
    await writeFile(join(client, "dipper.env"), `DIPPER_VERSION=1.3.0\nDIPPER_HOST=${HOST}\n`);
    restart([client]);
    await eventually(async () => {
      expect(await ranLog()).toContainEqual<unknown>(
        expect.stringContaining(`pnpm setup:native in ${join(home, ".dipper/releases/1.3.0")}`),
      );
    });
  });

  it("reads a relative DIPPER_ENV_FILE from where it was run, not from the release", async () => {
    restart([client], { DIPPER_ENV_FILE: "repo.env" });
    await eventually(async () => {
      expect(await ranLog()).toHaveLength(6);
    });
    expect(await ranLog()).toContainEqual<unknown>(
      expect.stringMatching(new RegExp(`^pnpm stack .* ${join(home, "repo.env")} `)),
    );
  });

  it.each([
    ["no pin", undefined, /DIPPER_VERSION=MAJOR\.MINOR\.PATCH in .*dipper\.env/],
    ["a pin that isn't a version", "DIPPER_VERSION=main\n", /DIPPER_VERSION=MAJOR\.MINOR\.PATCH/],
    [
      "no Dipper nightly tag",
      "DIPPER_VERSION=nightly\n",
      /no nightly tag.*fetch.*refs\/tags\/nightly/s,
    ],
    ["a version with no release tag", "DIPPER_VERSION=1.3.0\n", /no release tag v1\.3\.0.*fetch/s],
  ])("refuses a client with %s, before anything stops", async (_, pin, problem) => {
    await rm(join(client, "dipper.env"));
    if (pin !== undefined) {
      await writeFile(join(client, "dipper.env"), pin);
    }
    expect(failure([client])).toMatch(problem);
    expect(await ranLog()).toEqual([]);
  });

  it("refuses a client pinned to another machine, naming it, before anything stops", async () => {
    await writeFile(join(client, "dipper.env"), "DIPPER_VERSION=1.2.0\nDIPPER_HOST=elsewhere\n");
    const problem = failure([client]);
    expect(problem).toContain("Beta Dipper runs on elsewhere");
    expect(problem).toContain(`not on this machine, ${HOST}`);
    expect(await ranLog()).toEqual([]);
  });

  it("warns once, and restarts, a client whose dipper.env names no machine", async () => {
    await writeFile(join(client, "dipper.env"), "DIPPER_VERSION=1.2.0\n");
    const { stderr } = spawnSync(join(dipper, "stack/restart.sh"), [client], {
      cwd: home,
      encoding: "utf8",
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, DIPPER_PIPELINES_DIR: pipelines },
    });
    expect(stderr.match(/names no DIPPER_HOST/gu)).toHaveLength(1);
    await eventually(async () => {
      expect(await ranLog()).toHaveLength(6);
    });
  });

  describe("with a web service named in dipper.env", () => {
    const service = "beta-web.service";
    const dropIn = () => join(home, ".config/systemd/user", `${service}.d`, "override.conf");

    /** Stand-in systemd on a Linux machine, where beta-web.service is a --user unit on port 5174. */
    beforeEach(async () => {
      await writeFile(
        join(client, "dipper.env"),
        `DIPPER_VERSION=1.2.0\nDIPPER_HOST=${HOST}\nDIPPER_WEB_SERVICE=${service}\n`,
      );
      await stub(
        join(bin, "uname"),
        'if [[ $1 == -s ]]; then cat "$HOME/kernel" 2>/dev/null || echo Linux; else exec /usr/bin/uname "$@"; fi',
      );
      await stub(
        join(bin, "systemctl"),
        [
          'if [[ "$*" == *LoadState* ]]; then cat "$HOME/load-state" 2>/dev/null || echo loaded',
          'elif [[ "$*" == *MainPID* ]]; then echo 4242',
          'elif [[ "$*" == *NeedDaemonReload* ]]; then cat "$HOME/need-reload" 2>/dev/null || echo no',
          'elif [[ "$*" == *DropInPaths* ]]; then cat "$HOME/drop-ins" 2>/dev/null || true',
          // What systemd runs: the drop-in's ExecStart, as systemctl show prints it.
          'elif [[ "$*" == *ExecStart* ]]; then cat "$HOME/exec-start" 2>/dev/null ||',
          `  sed -n 's|^ExecStart=\\(/.*\\)|{ argv[]=\\1 ; }|p' "$HOME/.config/systemd/user/${service}.d/override.conf" | tr -d '"'`,
          'elif [[ $2 == is-active ]]; then cat "$HOME/active" 2>/dev/null || echo active',
          'else echo "systemctl $*" >>"$HOME/ran.log"',
          // A load someone started just before the service stopped.
          '  [[ $2 == stop && -f $HOME/after-stop.json ]] && cp "$HOME/after-stop.json" "$HOME/runs.json"; true; fi',
        ].join("\n"),
      );
      // The service's process listens on the port its environment names, set by an EnvironmentFile.
      await stub(
        join(bin, "ss"),
        `echo "LISTEN 0 511 127.0.0.1:5174 0.0.0.0:* users:((\\"node\\",pid=\${LISTENER:-4242},fd=21))"`,
      );
      await mkdir(join(home, "proc/4242"), { recursive: true });
      await writeFile(
        join(home, "proc/4242/environ"),
        "PATH=/usr/bin\0DIPPER_WEB_URL=http://127.0.0.1:5174\0",
      );
    });

    it("restores the service without replacing stacks if the pond cannot listen", async () => {
      await stub(join(bin, "node"), "exit 1");
      expect(failure([client])).toContain("maintenance page");
      const ran = await ranLog();
      expect(ran.at(-1)).toBe(`systemctl --user start ${service}`);
      expect(ran.join("\n")).not.toContain("up --no-build");
    });

    it.each([
      ["1.1.0", "Dipper is updating"],
      ["1.2.0", "Dipper will be back shortly"],
      ["nightly-0123456789ab", "Dipper is updating"],
      ["same nightly", "Dipper will be back shortly"],
    ])(
      "serves the pond on the previous service address during a restart from %s",
      async (version, heading) => {
        let previous = version;
        if (version === "same nightly") {
          gitIn(dipper, ["tag", "nightly"]);
          previous = `nightly-${gitIn(dipper, ["rev-parse", "HEAD"]).slice(0, 12)}`;
          await writeFile(
            join(client, "dipper.env"),
            `DIPPER_VERSION=nightly\nDIPPER_HOST=${HOST}\nDIPPER_WEB_SERVICE=${service}\n`,
          );
        }
        const socket = createServer();
        await new Promise<void>((done) => socket.listen(0, "127.0.0.1", done));
        const address = socket.address();
        socket.close();
        if (address === null || typeof address === "string") {
          throw new Error("No test port");
        }
        const url = `http://127.0.0.1:${String(address.port)}`;
        await writeFile(join(home, "proc/4242/environ"), `DIPPER_WEB_URL=${url}\0`);
        await symlink(join(ROOT, "packages/ui"), join(dipper, "packages/ui"));
        await stub(
          join(bin, "curl"),
          `if [[ $* == */version ]]; then echo ${previous}; elif [[ $* == */graphql ]]; then cat "$HOME/runs.json"; fi`,
        );
        const pnpm = join(bin, "pnpm");
        await writeFile(
          pnpm,
          `${await readFile(pnpm, "utf8")}
if [[ $1 == stack ]]; then
  node --input-type=module -e '
    const page = await fetch("${url}/apps/report?year=2025", { headers: {accept: "text/html"} });
    const health = await fetch("${url}/healthz");
    console.log(page.status, health.status, await page.text());' >"$HOME/visitor"
fi`,
        );
        restart([client]);
        const page = await readFile(join(home, "visitor"), "utf8");
        expect(page).toContain("503 503");
        expect(page).toContain(heading);
        expect(page).toContain("<svg");
        await new Promise<void>((done) => socket.listen(address.port, "127.0.0.1", done));
        socket.close();
      },
    );

    it("runs the client's web service from the pinned release, instead of its own web app", async () => {
      const out = restart([client]);
      const release = join(home, ".dipper/releases/1.2.0");
      const revision = gitIn(pipelines, ["rev-parse", "HEAD"]);
      const contract = join(home, ".dipper/clients/Beta Dipper/toolkit", revision, "contract.json");
      expect(await ranLog()).toEqual<unknown>([
        expect.stringContaining("pnpm install --frozen-lockfile"),
        expect.stringContaining("pnpm --filter @dipper/ui build"),
        expect.stringContaining("build transformations-check"),
        // Stopped before the last look at Dagster, so no load starts that the restart would stop.
        `systemctl --user stop ${service}`,
        expect.stringContaining("up --no-build"),
        expect.stringContaining(`pnpm stack in ${release}`),
        "systemctl --user daemon-reload",
        `systemctl --user restart ${service}`,
      ]);
      // The bare client name would resolve beside the release, so the service names the folder.
      expect(await readFile(dropIn(), "utf8")).toBe(
        [
          "# Written by Dipper's pnpm client:restart: it runs the Dipper release the client's",
          "# dipper.env pins. Each restart replaces this file.",
          `# Client: ${client}`,
          "[Service]",
          `WorkingDirectory=${release}`,
          "ExecStart=",
          // Set where it starts, so no EnvironmentFile= of the unit's replaces them:
          [
            "ExecStart=/usr/bin/env",
            `"DIPPER_ENV_FILE=${join(dipper, ".env")}"`,
            // the data folder the stack mounts, even when the caller's shell named another,
            `"DIPPER_DATA_DIR=${join(home, ".dipper/clients/Beta Dipper")}"`,
            `"DIPPER_SANDBOX_IMAGE=dipper-sandbox:1.2.0"`,
            // a wait for the client's stack to come back after the machine restarts,
            `"DIPPER_STACK_WAIT_SECONDS=120"`,
            // and the toolkit release's contract and notes, as the stack has them.
            `"DIPPER_PIPELINES_CONTRACT=${contract}"`,
            `"DIPPER_PIPELINES_CHANGELOG=${join(pipelines, "CHANGELOG.md")}"`,
            `"${release}/stack/web.sh" --built --chat "${client}" --fixed-port`,
          ].join(" "),
          "",
        ].join("\n"),
      );
      expect(out).toContain(
        `Dipper 1.2.0 for Beta Dipper is at http://127.0.0.1:5174 (${service})`,
      );
    });

    it("refuses a nightly that changed since review, before stopping anything", async () => {
      const reviewed = [client, "--nightly-commit", tagged];
      expect(failure(reviewed)).toContain("DIPPER_VERSION=nightly");
      gitIn(dipper, ["tag", "nightly"]);
      await writeFile(
        join(client, "dipper.env"),
        `DIPPER_VERSION=nightly\nDIPPER_HOST=${HOST}\nDIPPER_WEB_SERVICE=${service}\n`,
      );
      expect(failure(reviewed)).toContain("nightly tag has changed");
      expect(await ranLog()).toEqual([]);
    });

    it("refuses a shared sandbox image across nightly commits", async () => {
      await writeFile(
        join(client, "dipper.env"),
        `DIPPER_VERSION=nightly\nDIPPER_HOST=${HOST}\nDIPPER_WEB_SERVICE=${service}\n`,
      );
      for (const ref of [tagged, "HEAD"]) {
        gitIn(dipper, ["tag", "-f", "nightly", ref]);
        expect(failure([client], { DIPPER_SANDBOX_IMAGE: "custom:shared" })).toContain(
          "Unset DIPPER_SANDBOX_IMAGE",
        );
      }
      expect(await ranLog()).toEqual([]);
    });

    it("moves only the restarting client to the new Dipper nightly, with a separate build and image", async () => {
      const store = join(home, "builds");
      await mkdir(store);
      await symlink(store, join(home, ".dipper/releases"));
      await writeFile(
        join(client, "dipper.env"),
        `DIPPER_VERSION=nightly\nDIPPER_HOST=${HOST}\nDIPPER_WEB_SERVICE=${service}\n`,
      );
      // Neither a branch called nightly nor newer work in the checkout is the tested tag.
      gitIn(dipper, ["branch", "nightly", tagged]);
      gitIn(dipper, ["tag", "nightly"]);
      const first = gitIn(dipper, ["rev-parse", "HEAD"]);
      gitIn(dipper, ["commit", "--allow-empty", "-qm", "Next build"]);
      const next = gitIn(dipper, ["rev-parse", "HEAD"]);
      const runNightly = async (commit: string) => {
        restart(commit === first ? [client] : [client, "--nightly-commit", commit]);
        const release = join(home, ".dipper/releases", `nightly-${commit}`);
        const unit = await readFile(dropIn(), "utf8");
        expect(unit).toContain(`WorkingDirectory=${release}`);
        expect(unit).toContain(`DIPPER_SANDBOX_IMAGE=dipper-sandbox:nightly-${commit}`);
        expect(await ranLog()).toContainEqual<unknown>(
          expect.stringContaining(`pnpm --filter @dipper/ui build in ${release}`),
        );
        expect(
          await import(join(await realpath(release), "packages/core/src/version.ts")),
        ).toMatchObject({
          version: `nightly-${commit.slice(0, 12)}`,
        });
        expect(await readFile(join(release, "VERSION"), "utf8")).toBe("1.2.0\n");
        return release;
      };
      const original = await runNightly(first);
      gitIn(dipper, ["tag", "-f", "nightly", next]);
      await runNightly(next);
      expect(gitIn(original, ["rev-parse", "HEAD"])).toBe(first);
    });

    it.each(["index.js", "data.js"])(
      "keeps the service running when a prepared release has lost %s",
      async (asset) => {
        restart([client]);
        await rm(join(home, ".dipper/releases/1.2.0/packages/ui/dist/assets", asset));
        await rm(join(home, "ran.log"));
        expect(failure([client])).toContain("incomplete web build");
        expect(await ranLog()).not.toContainEqual(`systemctl --user stop ${service}`);
      },
    );

    it("reloads systemd only when the release changes", async () => {
      restart([client]);
      await rm(join(home, "ran.log"));
      restart([client]);
      expect(await ranLog()).toContainEqual(`systemctl --user restart ${service}`);
      expect(await ranLog()).not.toContainEqual("systemctl --user daemon-reload");
      expect(await ranLog()).not.toContainEqual(
        expect.stringContaining("pnpm --filter @dipper/ui build"),
      );
    });

    it("refuses, before anything stops, to replace an override.conf Dipper didn't write", async () => {
      await mkdir(dirname(dropIn()), { recursive: true });
      await writeFile(dropIn(), "[Service]\nEnvironment=PATH=/opt/node/bin\n");
      expect(failure([client])).toContain(
        `${dropIn()} isn't Dipper's, and client:restart replaces it on each restart.`,
      );
      expect(await ranLog()).toEqual([]);
      expect(await readFile(dropIn(), "utf8")).toBe("[Service]\nEnvironment=PATH=/opt/node/bin\n");
    });

    it("refuses, before anything stops, a service another client's drop-in runs", async () => {
      await mkdir(dirname(dropIn()), { recursive: true });
      const other = [
        "# Written by Dipper's pnpm client:restart: it runs the Dipper release the client's",
        "# dipper.env pins. Each restart replaces this file.",
        "# Client: /srv/other-client",
        "",
      ].join("\n");
      await writeFile(dropIn(), other);
      expect(failure([client])).toContain(`${service} runs /srv/other-client, not ${client}`);
      expect(await ranLog()).toEqual([]);
      expect(await readFile(dropIn(), "utf8")).toBe(other);
    });

    it("waits on the scheme's port for a web URL that names none", async () => {
      await writeFile(join(home, "proc/4242/environ"), "DIPPER_WEB_URL=http://127.0.0.1\0");
      await stub(
        join(bin, "ss"),
        `[[ "$*" == *":80"* ]] && echo "LISTEN 0 511 127.0.0.1:80 0.0.0.0:* users:((\\"node\\",pid=4242,fd=21))"`,
      );
      expect(restart([client], { DIPPER_WEB_WAIT_SECONDS: "5" })).toContain(
        "is at http://127.0.0.1 (",
      );
    }, 15_000);

    it("starts the service again when a load started just before it stopped", async () => {
      await writeFile(join(home, "after-stop.json"), RUNNING);
      expect(failure([client])).toMatch(/shopify_orders/);
      expect(await ranLog()).toEqual<unknown>([
        expect.stringContaining("pnpm install"),
        expect.stringContaining("pnpm --filter @dipper/ui build"),
        expect.stringContaining("build transformations-check"),
        `systemctl --user stop ${service}`,
        `systemctl --user start ${service}`,
      ]);
    });

    it("refuses, before anything stops, another drop-in that sets what the service runs", async () => {
      const local = join(home, ".config/systemd/user", `${service}.d`, "zz-local.conf");
      await mkdir(dirname(local), { recursive: true });
      await writeFile(local, "[Service]\nExecStart=\nExecStart=/srv/old/stack/web.sh\n");
      await writeFile(join(home, "drop-ins"), `${dropIn()} ${local}\n`);
      expect(failure([client])).toContain(`${local} sets ExecStart`);
      expect(await ranLog()).toEqual([]);
    });

    it("refuses when systemd still runs something else after the reload", async () => {
      await writeFile(join(home, "exec-start"), "{ argv[]=/srv/old/stack/web.sh ; }\n");
      expect(failure([client])).toMatch(/still runs \{ argv\[\]=\/srv\/old\/stack\/web\.sh/u);
      expect(await ranLog()).not.toContainEqual(`systemctl --user restart ${service}`);
    });

    it("reloads systemd again when an earlier reload didn't take", async () => {
      restart([client]);
      await rm(join(home, "ran.log"));
      await writeFile(join(home, "need-reload"), "yes\n");
      restart([client]);
      expect(await ranLog()).toContainEqual("systemctl --user daemon-reload");
    });

    it.each([
      ["a machine without systemd", "kernel", "Darwin", /needs Linux with systemd/],
      ["a service that isn't a --user unit here", "load-state", "not-found", /systemctl --user/],
    ])("refuses %s, before anything stops", async (_, file, text, problem) => {
      await writeFile(join(home, file), `${text}\n`);
      expect(failure([client])).toMatch(problem);
      expect(await ranLog()).toEqual([]);
    });

    it("refuses a service name that isn't a systemd service", async () => {
      await writeFile(
        join(client, "dipper.env"),
        `DIPPER_VERSION=1.2.0\nDIPPER_HOST=${HOST}\nDIPPER_WEB_SERVICE=beta web\n`,
      );
      expect(failure([client])).toMatch(/DIPPER_WEB_SERVICE/);
      expect(await ranLog()).toEqual([]);
    });

    it("doesn't take another process on the service's port for the service", () => {
      const problem = failure([client], { LISTENER: "777", DIPPER_WEB_WAIT_SECONDS: "2" });
      expect(problem).toMatch(/didn't answer at http:\/\/127\.0\.0\.1:5174/);
    }, 15_000);

    it("says where to look when the service doesn't come up", async () => {
      await writeFile(join(home, "active"), "failed\n");
      expect(failure([client])).toMatch(/journalctl --user -u beta-web\.service/);
    }, 15_000);
  });

  it("runs a client pinned to nightly on the images the nightly tag names", async () => {
    gitIn(pipelines, ["tag", "nightly"]);
    await writeFile(join(client, "toolkit.env"), "TOOLKIT_VERSION=nightly\n");
    const out = restart([client]);
    await eventually(async () => {
      expect(await ranLog()).toHaveLength(6);
    });
    expect((await ranLog())[3]).toMatch(/up --no-build .*analytics-ingestion:nightly /);
    expect(out).toContain("toolkit nightly");
    // toolkit.get reads the nightly commit's notes, not the checkout's.
    const nightly = gitIn(pipelines, ["rev-parse", "nightly"]);
    expect(
      existsSync(join(home, ".dipper/clients/Beta Dipper/toolkit", nightly, "CHANGELOG.md")),
    ).toBe(true);
  });

  it("refuses nightly images built from another commit than the nightly tag", async () => {
    await writeFile(join(client, "toolkit.env"), "TOOLKIT_VERSION=nightly\n");
    expect(failure([client])).toMatch(/no nightly tag/);
    gitIn(pipelines, ["commit", "-qam", "Newer nightly"]);
    gitIn(pipelines, ["tag", "nightly"]);
    expect(failure([client])).toMatch(
      /nightly images are from [0-9a-f]{40}, but the nightly tag is [0-9a-f]{40}\. .*release nightly/s,
    );
    expect(await ranLog()).toEqual([]);
  });

  it("refuses a tag that isn't a release of its version", async () => {
    gitIn(dipper, ["tag", "v1.3.0"]);
    await writeFile(join(client, "dipper.env"), "DIPPER_VERSION=1.3.0\n");
    expect(failure([client])).toMatch(/v1\.3\.0 is not an annotated release tag/);
    gitIn(dipper, ["tag", "--annotate", "v1.4.0", "--message", "Mistagged"]);
    await writeFile(join(client, "dipper.env"), "DIPPER_VERSION=1.4.0\n");
    expect(failure([client])).toMatch(/VERSION at v1\.4\.0 is not 1\.4\.0/);
    expect(await ranLog()).toEqual([]);
  });

  it("refuses a release checkout that has moved or been edited", async () => {
    const release = join(home, ".dipper/releases/1.2.0");
    gitIn(dipper, ["worktree", "add", "--quiet", "--detach", release, "HEAD"]);
    expect(failure([client])).toMatch(/not a clean checkout of v1\.2\.0/);
    gitIn(release, ["checkout", "--quiet", "--detach", "v1.2.0"]);
    await writeFile(join(release, "VERSION"), "edited\n");
    expect(failure([client])).toMatch(/not a clean checkout of v1\.2\.0/);
    gitIn(release, ["checkout", "--quiet", "--", "VERSION"]);
    // Dipper reads some folders whole, such as docs/guide, so a new file there changes it too.
    await writeFile(join(release, "page.md"), "Not in the release.\n");
    expect(failure([client])).toMatch(/not a clean checkout of v1\.2\.0/);
    expect(await ranLog()).toEqual([]);
  });

  it("refuses while a load is queued or running, since a restart stops it", async () => {
    await writeFile(join(home, "runs.json"), RUNNING);
    expect(failure([client])).toMatch(/shopify_orders/);
    expect(await ranLog()).toEqual([]);
  });

  it("checks again when a load enters the queue during the build", async () => {
    await writeFile(join(home, "after-build.json"), RUNNING);
    expect(failure([client])).toMatch(/shopify_orders/);
    expect(await ranLog()).toEqual<unknown>([
      expect.stringContaining("pnpm install"),
      expect.stringContaining("pnpm --filter @dipper/ui build"),
      expect.stringContaining("build transformations-check"),
    ]);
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

  it("refuses linked web files before stopping services, leaving their targets alone", async () => {
    const data = join(home, ".dipper/clients/Beta Dipper");
    const target = join(home, "other-file");
    await writeFile(target, "untouched");
    await chmod(target, 0o644);
    const log = join(data, "web.log");
    await symlink(target, log);
    expect(failure([client])).toContain("web.log");
    await rm(log);
    await link(target, join(data, "web.listener"));
    expect(failure([client])).toContain("web.listener");
    expect(await ranLog()).toEqual([]);
    expect((await stat(target)).mode & 0o777).toBe(0o644);
    expect(await readFile(target, "utf8")).toBe("untouched");
  });

  it("refuses a data folder another user can write before launching anything", async () => {
    await chmod(join(home, ".dipper/clients/Beta Dipper"), 0o770);
    expect(failure([client])).toContain("directory");
    expect(await ranLog()).toEqual([]);
  });

  it("refuses public Pipelines settings before starting services", async () => {
    await chmod(join(home, ".dipper/clients/Beta Dipper/pipelines/pipelines.env"), 0o644);
    expect(failure([client])).toContain("0600");
    expect(existsSync(join(home, "ran.log"))).toBe(false);
  });

  it("refuses a client without Pipelines settings, or a name with no folder", async () => {
    await rm(join(home, ".dipper/clients/Beta Dipper/pipelines/pipelines.env"));
    expect(failure([client])).toMatch(/pipelines\.env/);
    expect(failure(["no-such-client"])).toMatch(/clients\/no-such-client/);
    expect(failure([])).toMatch(/Usage/);
    expect(await ranLog()).toEqual([]);
  });
});
