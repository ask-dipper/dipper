import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "bun:test";

const SCRIPT = fileURLToPath(new URL("./install-blocked-names.sh", import.meta.url));
let repo: string;

function install(names?: string) {
  return spawnSync("bash", [SCRIPT], {
    cwd: repo,
    env: { PATH: "/usr/bin:/bin", ...(names === undefined ? {} : { DIPPER_BLOCKED_NAMES: names }) },
    encoding: "utf8",
    timeout: 5000,
  });
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "dipper-names-"));
  execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: repo, timeout: 5000 });
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

test("writes one name per line, readable only by the owner, and prints nothing", () => {
  const run = install(" Velvet Finch ,finch,,");
  const file = join(repo, ".git/blocked-names");
  expect(run.status).toBe(0);
  expect(run.stdout + run.stderr).toBe("");
  expect(readFileSync(file, "utf8")).toBe("Velvet Finch\nfinch\n");
  expect(statSync(file).mode & 0o777).toBe(0o600);
});

test("leaves the clone alone when the variable is unset or holds no name", () => {
  expect(install().status).toBe(0);
  expect(install(" , ").status).toBe(0);
  expect(existsSync(join(repo, ".git/blocked-names"))).toBe(false);
  writeFileSync(join(repo, ".git/blocked-names"), "finch\n");
  expect(install().status).toBe(0);
  expect(readFileSync(join(repo, ".git/blocked-names"), "utf8")).toBe("finch\n");
});
