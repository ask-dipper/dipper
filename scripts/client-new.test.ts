// A new client's repo, made in a temporary folder.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { clientFrom, makeClientRepo, pinProblem } from "./client-new.ts";

/** The Dipper release this checkout is, or follows: the one a new client pins. */
const DIPPER = (await readFile(resolve(import.meta.dirname, "../VERSION"), "utf8")).trim();

/** This machine's short host name, which a new client's repo names as the one it runs on. */
const HOST = hostname().split(".")[0] ?? "";

const ASKED = { timezone: "America/Los_Angeles", admin: "dev@beta.com", offset: "7" };

let target: string;

beforeEach(async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "dipper-client-new-")));
  target = join(home, "beta-blankets");
});

const git = (args: readonly string[]) =>
  execFileSync("git", [`--git-dir=${join(target, ".git")}`, `--work-tree=${target}`, ...args], {
    cwd: target,
    encoding: "utf8",
  });

async function made(options: { warehouse?: string; adminRole?: string } = {}): Promise<void> {
  const client = clientFrom({ folder: target, ...ASKED, ...options });
  if (typeof client === "string") {
    throw new Error(client);
  }
  await makeClientRepo(target, client);
}

describe("clientFrom", () => {
  it("names the client after its folder and pins the toolkit and this Dipper release", () => {
    expect(clientFrom({ folder: target, ...ASKED })).toEqual({
      name: "beta-blankets",
      timezone: "America/Los_Angeles",
      admin: "dev@beta.com",
      offset: 7,
      toolkit: "2.1.1",
      dipper: DIPPER,
      host: HOST,
      warehouse: "snowflake",
      adminRole: "developer",
    });
  });

  it.each([
    [{ folder: "/tmp/Beta Blankets" }, /lowercase with dashes/u],
    [{ timezone: "Mars/Phobos" }, /--timezone/u],
    [{ admin: "dev" }, /--admin/u],
    [{ offset: "0" }, /--offset/u],
    [{ warehouse: "duckdb" }, /--warehouse/u],
    [{ adminRole: "owner" }, /--admin-role/u],
  ])("refuses %o", (change, problem) => {
    expect(clientFrom({ folder: target, ...ASKED, ...change })).toMatch(problem);
  });
});

describe("pinProblem", () => {
  it("passes a version with its annotated release tag, and refuses one without", () => {
    expect(pinProblem("0.0.1", { kind: "tag", version: "0.0.1" })).toBeUndefined();
    expect(pinProblem("0.0.1", undefined)).toMatch(/no release tag v0\.0\.1.*fetch --tags/su);
    expect(pinProblem("0.0.1", { kind: "commit", version: "0.0.1" })).toMatch(
      /v0\.0\.1 is not an annotated release tag/u,
    );
  });

  it("refuses a tag whose VERSION is another version, as pnpm client:restart does", () => {
    for (const version of ["0.0.2", "0.0.1 ", undefined]) {
      expect(pinProblem("0.0.1", { kind: "tag", version })).toMatch(/VERSION at v0\.0\.1 is not/u);
    }
  });
});

describe("makeClientRepo", () => {
  it("writes what Pipelines and Dipper each read, and commits it once as the admin", async () => {
    await made();
    expect(await readdir(target)).toEqual(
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

  it("starts with no source, in the shape Pipelines reads", async () => {
    await made();
    const read = async (file: string) => readFile(join(target, file), "utf8");
    const config = await read("client.yaml");
    expect(config).toContain("client: beta-blankets\nreporting_time_zone: America/Los_Angeles\n");
    expect(config).toContain("warehouse: snowflake\n");
    expect(config).toContain("sources: {}\n");
    expect(await read("dipper.config.yaml")).not.toMatch(/^timezone:/mu);
    const project = await read("transform/dbt_project.yml");
    expect(project).toContain("name: beta_blankets\n");
    expect(project).toContain("profile: analytics\n");
    // Pipelines' check needs an owner on every model.
    expect(project).toContain("    +meta:\n      owner: beta-blankets\n");
    expect(await read("access.yaml")).toContain(
      "email: dev@beta.com, role: developer, admin: true",
    );
    expect(await read(".env.example")).toContain("DIPPER_PORT_OFFSET=7\n");
    // pnpm client:restart runs the Dipper release this pins.
    expect(await read("dipper.env")).toMatch(new RegExp(`^DIPPER_VERSION=${DIPPER}$`, "mu"));
    // Every stack command for the client refuses to run on another machine.
    expect(await read("dipper.env")).toMatch(new RegExp(`^DIPPER_HOST=${HOST}$`, "mu"));
  });

  it("starts with the coverage cube, so freshness shows once a load has run", async () => {
    await made();
    const cube = await readFile(join(target, "model/cubes/coverage.yml"), "utf8");
    expect(cube).toContain("  - name: coverage\n    sql_table: pipelines.coverage\n");
    // Snowflake's SQL, as the client's cube.js reads Snowflake.
    expect(cube).toContain("to_char(convert_timezone('UTC', complete_until)");
  });

  it("starts with the calendar cube, in the warehouse's SQL and the client's time zone", async () => {
    await made();
    const cube = await readFile(join(target, "model/cubes/calendar.yml"), "utf8");
    expect(cube).toContain("  - name: calendar\n");
    expect(cube).toContain("    calendar: true\n");
    // Snowflake's SQL, as the client's cube.js reads Snowflake.
    expect(cube).toContain("TABLE(GENERATOR(ROWCOUNT => 18263))");
    expect(cube).toContain("America/Los_Angeles");
    expect(cube).not.toContain("generate_series");
  });

  it("creates a DuckLake client with read-only Cube access and an editor admin", async () => {
    await made({ warehouse: "ducklake", adminRole: "editor" });
    const read = async (file: string) => readFile(join(target, file), "utf8");
    expect(await read("client.yaml")).toContain("warehouse: ducklake\n");
    expect(await read("access.yaml")).toContain("email: dev@beta.com, role: editor, admin: true");
    const env = await read(".env.example");
    expect(env).toContain("CUBEJS_DB_TYPE=duckdb\n");
    expect(env).toContain("DIPPER_LAKE_VOLUME=analytics-pipelines-development_lake\n");
    expect(env).toContain("DIPPER_LAKE_NETWORK=analytics-pipelines-development_network\n");
    expect(env).toContain("PGHOST=analytics-pipelines-development-postgres-1\n");
    expect(env).toContain("PGUSER=ducklake_reader\n");
    expect(env).toContain("CUBEJS_DB_DUCKDB_EXTENSIONS=ducklake,postgres\n");
    expect(env).not.toContain("SNOWFLAKE");
    const cube = await read("cube.js");
    expect(cube).toContain("ATTACH 'ducklake:postgres:' AS lake");
    expect(cube).toContain("DATA_PATH '/lake/data/', OVERRIDE_DATA_PATH TRUE, READ_ONLY");
    expect(cube).toContain("METADATA_SCHEMA 'lake'");
    const coverage = await read("model/cubes/coverage.yml");
    expect(coverage).toContain("sql_table: lake.pipelines.coverage");
    expect(coverage).toContain("strftime(timezone('UTC', complete_until)");
    const calendar = await read("model/cubes/calendar.yml");
    expect(calendar).toContain("    calendar: true\n");
    expect(calendar).toContain("generate_series(DATE '2000-01-01', DATE '2049-12-31'");
    expect(calendar).toContain("timezone('America/Los_Angeles', date_key::TIMESTAMP)");
    expect(calendar).not.toContain("GENERATOR");
  });

  it("refuses a folder that holds files", async () => {
    await made();
    await writeFile(join(target, "notes.txt"), "mine");
    const client = clientFrom({ folder: target, ...ASKED });
    await expect(
      makeClientRepo(target, typeof client === "string" ? never() : client),
    ).rejects.toThrow(/holds files already/u);
  });
});

function never(): never {
  throw new Error("The choices are valid.");
}

it("generates the client from the release even when the checkout's template changed", async () => {
  const folder = dirname(target);
  const repo = join(folder, "repo");
  const bin = join(folder, "bin");
  await Promise.all([mkdir(repo), mkdir(bin)]);
  const runGit = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  runGit("init", "--quiet");
  runGit("config", "user.name", "Setup");
  runGit("config", "user.email", "setup@example.org");
  await writeFile(join(repo, "template.txt"), "released template");
  runGit("add", ".");
  runGit("commit", "--quiet", "-m", "Released generator");
  runGit("tag", "-a", "v1.2.3", "-m", "Release");
  await writeFile(join(repo, "template.txt"), "unreleased template");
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
      process.execPath,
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
    await expect(readFile(join(target, "result.txt"), "utf8")).resolves.toBe("released template");
    await expect(readFile(join(target, "dipper.env"), "utf8")).resolves.toBe(
      "DIPPER_VERSION=1.2.3\n",
    );
    expect(runGit("worktree", "list", "--porcelain")).toBe(before);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
