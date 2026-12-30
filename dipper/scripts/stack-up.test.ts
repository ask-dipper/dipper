// stack/up.sh and stack/postgres-password.sh with made-up tools: what a person sees when the
// sign-in database can't be prepared.
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, expect, it } from "bun:test";

const ROOT = resolve(import.meta.dirname, "..");
const DOCKER_ERROR = "Error response from daemon: ports are not available: address already in use";

let home: string;

async function tool(name: string, body: string): Promise<void> {
  const path = join(home, "bin", name);
  await writeFile(path, `#!/usr/bin/env bash\n${body}\n`);
  await chmod(path, 0o755);
}

function script(path: string, settings: Record<string, string> = {}) {
  const { status, stdout, stderr } = spawnSync("bash", [path, "--no-sandbox"], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
      PATH: `${join(home, "bin")}:/usr/bin:/bin`,
      HOME: home,
      DIPPER_DATA_DIR: join(home, "data"),
      DIPPER_STACK_PASSWORD_FILE: join(home, "password"),
      ...settings,
    },
  });
  return { status, said: stdout + stderr };
}

/** A Docker whose one-off Postgres container does this. */
const docker =  async (container: string) =>
  tool("docker", `case "$*" in *" run "*) ${container} ;; *) echo "ran: $*" ;; esac`);

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "dipper-stack-up-"));
  await mkdir(join(home, "bin"));
  await tool("node", "exit 0");
  await tool("pnpm", "exit 0");
});

it("shows Docker's own error when the sign-in database can't be prepared", async () => {
  await docker(`echo "${DOCKER_ERROR}" >&2; exit 1`);
  const { status, said } = script("stack/up.sh");
  expect(status).toBe(1);
  expect(said).toContain(DOCKER_ERROR);
  expect(said).not.toContain("password file");
  expect(said).not.toContain("up -d");
});

it("says nothing about the sign-in database when it is ready", async () => {
  await docker("echo 'ALTER ROLE'; echo 'Container created' >&2; exit 0");
  const { status, said } = script("stack/up.sh");
  expect(status).toBe(0);
  expect(said).not.toContain("ALTER ROLE");
  expect(said).not.toContain("Container created");
  expect(said).toContain("up -d");
});

it("keeps the password's hash, which Postgres logs with a failed change, out of what it shows", async () => {
  await mkdir(join(home, "pg"));
  await writeFile(join(home, "pg", "PG_VERSION"), "18");
  await writeFile(join(home, "password"), "made-up");
  // The server writes to its log when pg_ctl was given one, and to the terminal otherwise.
  await tool(
    "gosu",
    `shift
if [[ $1 == mktemp ]]; then exec mktemp; fi
log=/dev/stderr
while [[ $# -gt 0 ]]; do
  case $1 in
    -l) log=$2; shift ;;
    psql) echo 'ERROR: cannot execute ALTER ROLE' >&2; exit 3 ;;
    start) starting=1 ;;
  esac
  shift
done
if [[ -n \${starting:-} ]]; then echo "STATEMENT: ALTER USER dipper PASSWORD 'SCRAM-SHA-256'" >>"$log"; fi`,
  );
  const { status, said } = script("stack/postgres-password.sh", {
    PGDATA: join(home, "pg"),
    POSTGRES_PASSWORD_FILE: join(home, "password"),
    TMPDIR: home,
  });
  expect(status).not.toBe(0);
  expect(said).toContain("cannot execute ALTER ROLE");
  expect(said).not.toContain("SCRAM");
});
