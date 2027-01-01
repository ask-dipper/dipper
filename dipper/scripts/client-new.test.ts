// A new client's repo, made in a temporary folder.
import { NODE } from "./test/node.ts";
import { contextFor, readConfig, runCommand } from "@dipper/core";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "./test/rejection.ts";
import { prepareSnowflake } from "./e2e/snowflake.ts";
import { clientFrom, makeClientRepo, pinProblem } from "./client-new.ts";

/** The toolkit release a new client pins: Dipper Connectors' latest, which `pnpm client:new` reads. */
const TOOLKIT = "8.1.0";

const ASKED = { timezone: "America/Los_Angeles", admin: "dev@beta.com", offset: "7" };

let target: string;

beforeEach(async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "dipper-client-new-")));
  target = join(home, "beta-blankets");
});

const read = async (file: string) => readFile(join(target, file), "utf8");

const git = (args: readonly string[]) =>
  execFileSync("git", [`--git-dir=${join(target, ".git")}`, `--work-tree=${target}`, ...args], {
    cwd: target,
    encoding: "utf8",
  });

async function made(options: { adminRole?: string } = {}): Promise<void> {
  const client = clientFrom({ folder: target, ...ASKED, ...options }, TOOLKIT);
  if (typeof client === "string") {
    throw new Error(client);
  }
  await makeClientRepo(target, client);
}

describe("clientFrom", () => {
  it.each([
    [{ folder: "/tmp/Beta Blankets" }, /lowercase with dashes/u],
    [{ timezone: "Mars/Phobos" }, /--timezone/u],
    [{ admin: "dev" }, /--admin/u],
    [{ offset: "0" }, /--offset/u],
    [{ warehouse: "duckdb" }, /--warehouse/u],
    [{ warehouse: "ducklake" }, /--warehouse/u],
    [{ warehouse: "motherduck" }, /--warehouse/u],
    [{ adminRole: "owner" }, /--admin-role/u],
  ])("refuses %o", (change, problem) => {
    expect(clientFrom({ folder: target, ...ASKED, ...change }, TOOLKIT)).toMatch(problem);
  });
});

describe("pinProblem", () => {
  it("passes a version with its annotated release tag, and refuses one without", () => {
    expect(pinProblem("0.0.1", { kind: "tag", version: "0.0.1" })).toBeUndefined();
    expect(pinProblem("0.0.1", undefined)).toMatch(
      /no release tag v0\.0\.1.*fetch origin tag v0\.0\.1/su,
    );
    expect(pinProblem("0.0.1", { kind: "commit", version: "0.0.1" })).toMatch(
      /v0\.0\.1 is not an annotated release tag/u,
    );
  });

  it("refuses a tag whose VERSION is another version, as pnpm client:restart does", () => {
    for (const version of ["0.0.2", "0.0.1 "]) {
      expect(pinProblem("0.0.1", { kind: "tag", version })).toMatch(/VERSION at v0\.0\.1 is not/u);
    }
    expect(pinProblem("0.0.1", { kind: "tag", version: undefined })).toMatch(
      /v0\.0\.1 .* from before Dipper moved/u,
    );
  });
});

describe("makeClientRepo", () => {
  it("writes what the connector library and the app each read, and commits it once as the admin", async () => {
    await made();
    expect(await readdir(target)).toEqual<unknown>(
      expect.arrayContaining([
        "client.yaml",
        "toolkit.env",
        "dipper.env",
        "Dockerfile.transformations",
        "transform",
        "dipper.config.yaml",
        "access.yaml",
        "cube.js",
        "model",
      ]),
    );
    expect(git(["log", "--format=%ae: %s"]).trim()).toBe(
      "dev@beta.com: Start beta-blankets's client repo",
    );
    expect(git(["status", "--porcelain"])).toBe("");
    // Dipper's stack refuses a .env the repo doesn't ignore.
    expect(git(["check-ignore", ".env"]).trim()).toBe(".env");
    expect((await stat(join(target, "check"))).mode & 0o111).not.toBe(0);
  });

  it("builds a Snowflake drill from the normal client, with scoped people and a table in its own schema", async () => {
    await prepareSnowflake(target, "DEV.DIPPER_CHECK_0123456789ABCDEF");
    expect(await read("client.yaml")).toContain("warehouse: snowflake");
    expect(await read("cube.js")).toContain("CUBEJS_DB_SNOWFLAKE_PRIVATE_KEY");
    expect(await read(".env.example")).not.toMatch(/DUCKDB/u);
    expect(await read("model/cubes/orders.yml")).toContain("includes: [amount]");
    const config = readConfig({
      DIPPER_REPO: target,
      DIPPER_CUBE_URL: "http://127.0.0.1:1/cubejs-api/v1",
      DIPPER_CUBE_SECRET: "synthetic",
      CUBEJS_DB_TYPE: "snowflake",
      CUBEJS_DB_NAME: "DEV",
    });
    const developer = await contextFor(config, "dev@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const viewer = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    expect(developer.person.groups).toEqual(["everyone", "finance"]);
    expect(viewer.person.groups).toEqual(["everyone"]);
    const warehouse = await runCommand("warehouse.get", {}, developer);
    expect(warehouse).toMatchObject({ ok: true, result: { kind: "snowflake" } });
    expect(warehouse).toHaveProperty(
      "result.reads",
      expect.arrayContaining([
        { database: "DEV", schema: "DIPPER_CHECK_0123456789ABCDEF", cubes: ["orders"] },
      ]),
    );
  });

  it("refuses a folder that holds files", async () => {
    await made();
    await writeFile(join(target, "notes.txt"), "mine");
    expect((await rejectionOf(made())).message).toMatch(/holds files already/u);
  });
});

it("generates the client from the release even when the checkout's template changed", async () => {
  const folder = dirname(target);
  const repo = join(folder, "repo");
  const bin = join(folder, "bin");
  const ours = join(repo, "dipper");
  await Promise.all([mkdir(ours, { recursive: true }), mkdir(bin)]);
  const runGit = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  runGit("init", "--quiet");
  runGit("config", "user.name", "Setup");
  runGit("config", "user.email", "setup@example.org");
  await writeFile(join(ours, "template.txt"), "released template");
  runGit("add", ".");
  runGit("commit", "--quiet", "-m", "Released generator");
  runGit("tag", "-a", "v1.2.3", "-m", "Release");
  await writeFile(join(ours, "template.txt"), "unreleased template");
  runGit("commit", "--quiet", "-am", "Change template");

  await writeFile(
    join(bin, "pnpm"),
    `#!/bin/sh
set -eu
case "$*" in
  "install --frozen-lockfile") ;;
  "run client:new "*)
    test "$(git rev-parse HEAD)" = "$(git rev-parse 'v1.2.3^{commit}')"
    mkdir "$3"
    cp template.txt "$3/result.txt"
    echo DIPPER_VERSION=1.2.3 > "$3/dipper.env"
    ;;
  *) exit 18 ;;
esac
`,
    { mode: 0o755 },
  );
  const before = runGit("worktree", "list", "--porcelain");
  try {
    const helper = join(import.meta.dirname, "client-new/released.ts");
    execFileSync(
      NODE,
      [
        "--input-type=module",
        "--eval",
        "const { generateAtRelease } = await import(process.argv[1]); process.exitCode = await generateAtRelease(process.argv[2], process.argv[3], [process.argv[4]]);",
        helper,
        repo,
        "v1.2.3^{commit}",
        target,
      ],
      { env: { PATH: `${bin}:/usr/bin:/bin`, TMPDIR: folder } },
    );
    expect(await read("result.txt")).toBe("released template");
    expect(await read("dipper.env")).toBe("DIPPER_VERSION=1.2.3\n");
    expect(runGit("worktree", "list", "--porcelain")).toBe(before);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
