// stack/toolkit.sh, which finds a client's pinned toolkit in this repo for `pnpm client:restart`.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

const SCRIPT = fileURLToPath(new URL("../stack/toolkit.sh", import.meta.url));
const STACK = dirname(SCRIPT);
/** A commit of the repo Dipper Connectors moved from, which this repo doesn't have. */
const OLD = "a".repeat(40);
/** restart.sh needs jq, which a Mac may have outside the system folders. */
const PATH = `${dirname(Bun.which("jq") ?? "/usr/bin/jq")}:/usr/bin:/bin`;
let work: string;
let repo: string;

function run(command: string, ...args: string[]) {
  return spawnSync(command, args, {
    cwd: work,
    encoding: "utf8",
    env: { HOME: work, PATH },
    timeout: 10_000,
  });
}

function git(...args: string[]): string {
  const { status, stdout, stderr } = run("git", "-C", repo, ...args);
  if (status !== 0) {
    throw new Error(stderr);
  }
  return stdout.trim();
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A path in Dipper Connectors' folder. */
const LIBRARY = "connectors";
const theirs = (path: string): string => `${LIBRARY}/${path}`;

function commit(files: Readonly<Record<string, string>>): string {
  for (const [path, text] of Object.entries(files)) {
    write(join(repo, path), text);
  }
  git("add", ".");
  git("commit", "--quiet", "--allow-empty", "--message", "Change");
  return git("rev-parse", "HEAD");
}

/** Calls one of the script's functions the way restart.sh does. */
const call = (name: string, ...args: string[]) =>
  run("bash", "-euo", "pipefail", "-c", 'source "$0"; "$@" || exit 2', SCRIPT, name, ...args);
const find = (version: string, revision: string) => call("toolkit_commit", repo, version, revision);

const release = (version: string) =>
  commit({
    VERSION: "0.10.0\n",
    "CHANGELOG.md": "Dipper's\n",
    [theirs("VERSION")]: `${version}\n`,
    [theirs("CHANGELOG.md")]: `## ${version}\n`,
    [theirs("contract.json")]: `{"client_yaml":{"warehouses":["ducklake","snowflake"]}}\n`,
    [theirs("deploy/compose/compose.yaml")]: "services: {}\n",
    [theirs("scripts/run_context.py")]: "print()\n",
    [theirs("scripts/private.py")]: "print()\n",
  });

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-toolkit-"));
  repo = join(work, "repo");
  writeFileSync(
    join(work, ".gitconfig"),
    "[user]\nname = Dipper Test\nemail = test@example.com\n[init]\ndefaultBranch = main\n",
  );
  run("git", "init", "--quiet", repo);
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

test("a restart uses the settings layout of the pinned app, independently of the library", () => {
  const client = join(work, "acme");
  write(join(client, "client.yaml"), "client: acme\n");
  write(join(client, "toolkit.env"), "TOOLKIT_VERSION=8.2.0\n");
  for (const file of ["restart.sh", "host.sh", "private-settings.sh", "toolkit.sh"]) {
    write(join(repo, "dipper/stack", file), readFileSync(join(STACK, file), "utf8"));
  }
  release("8.2.0");
  git("mv", LIBRARY, "pipelines");
  commit({ "dipper/VERSION": "0.11.0\n" });
  git("tag", "-a", "v0.11.0", "-m", "Old app");
  git("mv", "pipelines", LIBRARY);
  commit({ "dipper/VERSION": "0.12.0\n" });
  git("tag", "-a", "v0.12.0", "-m", "New app");

  // Stop at preflight: no credentials, Docker, real client or running service.
  function missingSettings(version: string): string {
    write(join(client, "dipper.env"), `DIPPER_VERSION=${version}\n`);
    const result = run("bash", join(repo, "dipper/stack/restart.sh"), client);
    expect(result.status).toBe(2);
    return result.stderr;
  }
  expect(missingSettings("0.11.0")).toContain("/clients/acme/pipelines/pipelines.env");
  expect(missingSettings("0.12.0")).toContain("/clients/acme/connectors/connectors.env");
});

describe("a pinned release", () => {
  test("is the commit its images name", () => {
    const built = release("8.1.0");
    release("8.2.0");
    expect(find("8.1.0", built)).toMatchObject({ status: 0, stdout: `${built}\n` });
  });

  test("reads and exports an image built from a release before the folder rename", () => {
    release("8.2.0");
    git("mv", LIBRARY, "pipelines");
    const old = commit({});
    git("tag", "pipelines-v8.2.0");
    git("mv", "pipelines", LIBRARY);
    release("8.3.0");
    expect(find("8.2.0", old)).toMatchObject({ status: 0, stdout: `${old}\n` });
    const folder = join(work, "data/toolkit", old);
    expect(call("toolkit_files", repo, old, folder).status).toBe(0);
    expect(readFileSync(join(folder, "CHANGELOG.md"), "utf8")).toBe("## 8.2.0\n");
  });

  test("built before the move is the commit its tag names", () => {
    const moved = release("8.0.0");
    git("tag", "--annotate", "pipelines-v8.0.0", "--message", "Toolkit 8.0.0");
    release("8.1.0");
    commit({ [theirs("deploy/release-commits.txt")]: `${"b".repeat(40)} 7.4.0\n${OLD} 8.0.0\n` });
    expect(find("8.0.0", OLD)).toMatchObject({ status: 0, stdout: `${moved}\n` });
    // The same old commit is no other version.
    expect(find("7.4.0", OLD).status).toBe(2);
  });

  test("built before the move says how to fetch its tag, and no other", () => {
    release("8.1.0");
    commit({ [theirs("deploy/release-commits.txt")]: `${OLD} 8.0.0\n` });
    const { status, stdout, stderr } = find("8.0.0", OLD);
    expect([status, stdout]).toEqual([2, ""]);
    expect(stderr).toContain(
      "git fetch --no-tags origin refs/tags/pipelines-v8.0.0:refs/tags/pipelines-v8.0.0",
    );
  });

  test("a shallow checkout can fetch a missing release from either side of the rename", () => {
    release("8.3.0");
    const { status, stderr } = find("8.2.0", OLD);
    expect(status).toBe(2);
    expect(stderr).toContain(
      "git fetch --no-tags origin 'refs/tags/connectors-v*:refs/tags/connectors-v*' 'refs/tags/pipelines-v*:refs/tags/pipelines-v*'",
    );
  });

  test("is refused when its images name another version's commit, or an unknown one", () => {
    const built = release("8.1.0");
    for (const revision of [built, OLD]) {
      const { status, stdout, stderr } = find("8.0.0", revision);
      expect([status, stdout]).toEqual([2, ""]);
      expect(stderr).toContain(`${revision}, which isn't toolkit 8.0.0 in this repo`);
    }
  });

  test("never matches Dipper's own version", () => {
    expect(find("0.10.0", release("8.1.0")).status).toBe(2);
  });
});

describe("a nightly pin", () => {
  test("is the commit connectors-nightly names, never Dipper's nightly", () => {
    const built = release("8.1.0");
    git("tag", "nightly");
    expect(find("nightly", built).stderr).toContain(
      "git fetch --no-tags origin +refs/tags/connectors-nightly:refs/tags/connectors-nightly",
    );
    git("tag", "connectors-nightly");
    expect(find("nightly", built)).toMatchObject({ status: 0, stdout: `${built}\n` });
  });

  test("accepts the last pre-rename nightly only until this checkout fetches the new tag", () => {
    release("8.2.0");
    git("mv", LIBRARY, "pipelines");
    const old = commit({});
    git("tag", "pipelines-nightly");
    git("mv", "pipelines", LIBRARY);
    const current = release("8.2.0");
    expect(find("nightly", old)).toMatchObject({ status: 0, stdout: `${old}\n` });
    expect(find("nightly", current).status).toBe(2);
    git("tag", "connectors-nightly");
    expect(find("nightly", old).status).toBe(2);
    expect(find("nightly", current)).toMatchObject({ status: 0, stdout: `${current}\n` });
  });

  test("asks for a new build once the tag moved", () => {
    const built = release("8.1.0");
    const moved = commit({});
    git("tag", "connectors-nightly");
    const { status, stdout, stderr } = find("nightly", built);
    expect([status, stdout]).toEqual([2, ""]);
    expect(stderr).toContain(`from ${built}, but the connectors-nightly tag is ${moved}`);
    expect(stderr).toContain("./scripts/platform local release nightly");
  });

  test("built before the move asks for a new build or a release", () => {
    release("8.1.0");
    git("tag", "connectors-nightly");
    const { status, stderr } = find("nightly", OLD);
    expect(status).toBe(2);
    expect(stderr).toContain("before Dipper Connectors moved into this repo");
    expect(stderr).toContain("pin a release in toolkit.env");
  });
});

describe("toolkit_files", () => {
  const listed = (folder: string) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" }).toSorted();

  test("exports what a client runs with, from Dipper Connectors' folder", () => {
    const built = release("8.1.0");
    const folder = join(work, "data/toolkit", built);
    expect(call("toolkit_files", repo, built, folder)).toMatchObject({ status: 0, stderr: "" });
    expect(listed(folder)).toEqual([
      "CHANGELOG.md",
      "contract.json",
      "deploy",
      "deploy/compose",
      "deploy/compose/compose.yaml",
      "scripts",
      "scripts/run_context.py",
    ]);
    expect(readFileSync(join(folder, "CHANGELOG.md"), "utf8")).toBe("## 8.1.0\n");
  });

  test("leaves nothing behind for a commit without Dipper Connectors' files", () => {
    for (const files of [{ "contract.json": "{}\n" }, { [theirs("contract.json")]: "" }]) {
      const empty = commit({ [theirs("README.md")]: "Dipper Connectors\n", ...files });
      const { status, stderr } = call("toolkit_files", repo, empty, join(work, "data/toolkit/x"));
      expect(status).toBe(2);
      expect(stderr).toContain(`Can't read the toolkit's files at ${empty}`);
      expect(readdirSync(join(work, "data/toolkit"))).toEqual([]);
    }
  });
});

describe("toolkit_warehouse", () => {
  const warehouse = (line: string) => {
    write(join(work, "client.yaml"), `version: 1\n${line}\nsources: {}\n`);
    write(
      join(work, "contract.json"),
      `{"client_yaml":{"warehouses":["ducklake","motherduck","snowflake"]}}`,
    );
    return call("toolkit_warehouse", join(work, "client.yaml"), join(work, "contract.json"));
  };

  test.each(["warehouse: motherduck", 'warehouse: "motherduck"  # hosted'])("reads %s", (line) => {
    expect(warehouse(line)).toMatchObject({ status: 0, stdout: "motherduck\n" });
  });

  test("refuses one the pinned toolkit doesn't have", () => {
    for (const line of ["warehouse: duckdb", "warehouse:", "client: acme"]) {
      const { status, stdout, stderr } = warehouse(line);
      expect([status, stdout]).toEqual([2, ""]);
      expect(stderr).toContain("ducklake, motherduck, snowflake");
    }
  });
});

test("restart refuses an invalid audit with the candidate image before replacing anything", () => {
  const file = join(work, "client.yaml");
  write(file, "sources: {orders: {schedule: {audits: {daily: {calendar: {rules: []}}}}}}\n");
  const result = run(
    "bash",
    "-euo",
    "pipefail",
    "-c",
    `
    source "$0"
    docker() {
      echo "$*"
      echo 'client.yaml: sources.orders.schedule.audits.daily.calendar.rules: enable a window' >&2
      return 1
    }
    toolkit_check "$1" 8.2.0
    echo replacing
  `,
    SCRIPT,
    file,
  );
  expect(result.status).not.toBe(0);
  expect(result.stdout).toContain("analytics-ingestion:8.2.0 check /etc/analytics/client.yaml");
  expect(result.stdout).toContain(file);
  expect(result.stderr).toContain("audits.daily.calendar.rules");
  expect(result.stderr).toContain(file);
  expect(result.stderr).toContain("Nothing was stopped");
  expect(result.stdout).not.toContain("replacing");
});

describe("the group that lets Dagster start jobs", () => {
  /** Calls toolkit_socket_group on a made-up system whose socket belongs to group 988. */
  function socketGroup(system: string, settings: string, env: Record<string, string> = {}) {
    const bin = join(work, "bin");
    write(join(bin, "uname"), `#!/bin/sh\necho ${system}\n`);
    write(join(bin, "stat"), "#!/bin/sh\necho 988\n");
    run("chmod", "+x", join(bin, "uname"), join(bin, "stat"));
    write(join(work, "connectors.env"), settings);
    write(join(work, "docker.sock"), "");
    return spawnSync(
      "bash",
      [
        "-euo",
        "pipefail",
        "-c",
        'source "$0"; toolkit_socket_group connectors.env "$1"',
        SCRIPT,
        env["SOCKET"] ?? "docker.sock",
      ],
      { cwd: work, encoding: "utf8", env: { HOME: work, PATH: `${bin}:${PATH}`, ...env } },
    );
  }

  test("is the socket's own on Linux", () => {
    const found = socketGroup("Linux", "DAGSTER_PORT=3001\n# DOCKER_SOCKET_GID=1\n");
    expect([found.status, found.stdout, found.stderr]).toEqual([0, "988\n", ""]);
  });

  test.each([
    ["on a Mac", "Darwin", "DAGSTER_PORT=3001\n", {}],
    ["when connectors.env sets it", "Linux", "DOCKER_SOCKET_GID=999\n", {}],
    ["when the environment sets it", "Linux", "", { DOCKER_SOCKET_GID: "999" }],
    ["without a socket", "Linux", "", { SOCKET: "missing.sock" }],
  ])("is left alone %s", (_when, system, settings, env) => {
    const found = socketGroup(system, settings, env);
    expect([found.status, found.stdout]).toEqual([0, ""]);
  });
});
