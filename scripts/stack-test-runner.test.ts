// Exercise the runner's lifetime without starting Docker.
import { NODE } from "./test/node.ts";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "bun:test";

const runner = join(import.meta.dirname, "../stack/test.sh");
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dipper-runner-test-"));
  const bin = join(dir, "bin");
  await mkdir(bin);
  const commands = {
    node: `if [[ $1 == -p ]]; then exec "$REAL_NODE" "$@"; fi
if [[ $1 == scripts/evals/experiment.ts && $2 == --worker ]]; then
  test -d "$DIPPER_TEST_DATA_DIR/cube-drafts" || exit 42
  echo "experiment $DOCKER_HOST $DIPPER_TEST_CUBE_URL $3" >> "$LOG"; exit 0
fi
mkdir -p "$2/.git" "$2/transform"`,
    uv: 'echo "$*" >> "$LOG"',
    docker: `echo "$*" >> "$LOG"
case " $* " in
  *" context inspect "*) echo "\${ENDPOINT:-unix:///var/run/docker.sock}" ;;
  *" up "*) exit "\${UP_EXIT:-0}" ;;
  *" port "*) echo "127.0.0.1:3\${!#}" ;;
  *" container ls "*) echo "leftover-test-container" ;;
esac`,
    pnpm: `test -d "$DIPPER_TEST_REPO/.git" || exit 42
echo "repo=$DIPPER_TEST_REPO" >> "$LOG"
echo "acme=$DIPPER_TEST_DATA_DIR" >> "$LOG"
echo "image=$DIPPER_TEST_SANDBOX_IMAGE" >> "$LOG"
echo "$DIPPER_TEST_CUBE_URL $DIPPER_TEST_PROXY_URL $DIPPER_TEST_DATABASE_URL" >> "$LOG"
if [[ $WAIT == yes ]]; then echo "started"; exec sleep 60; fi
exit "\${TEST_EXIT:-0}"`,
  };
  for (const [name, body] of Object.entries(commands)) {
    await writeFile(join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  }
});

afterEach(async () => rm(dir, { recursive: true, force: true }));

function start(name: string, env: Record<string, string> = {}, args: string[] = []) {
  const log = join(dir, name);
  const child = spawn("bash", [runner, ...args], {
    env: {
      PATH: [join(dir, "bin"), dirname(NODE), "/usr/bin", "/bin"].join(":"),
      TMPDIR: dir,
      LOG: log,
      REAL_NODE: NODE,
      ...env,
    },
  });
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return { child, ended, log: async () => readFile(log, "utf8") };
}

it("two runs use separate repos, Compose projects and images and tear down only their own", async () => {
  const runs = [start("a"), start("b", { TEST_EXIT: "19" })];
  expect(await Promise.all(runs.map(async (run) => run.ended))).toEqual([0, 19]);
  const logs = await Promise.all(runs.map(async (run) => run.log()));
  const resources = logs.map((log) => {
    const [, repo = "", acme = "", image = ""] =
      /^repo=(.+)\nacme=(.+)\nimage=(.+)$/m.exec(log) ?? [];
    expect(acme).not.toBe("");
    const project = image.replace(/-sandbox:local$/, "");
    expect(project).toMatch(/^dipper-test-[a-f0-9-]+$/);
    expect(repo).toBe(`${acme}/repo`);
    expect(log).toContain(`--project-dir ${repo}/transform --profiles-dir ${repo}/transform`);
    expect(log).toContain(
      "http://127.0.0.1:34000/cubejs-api/v1 http://127.0.0.1:34750 postgres://dipper:local-dev-only@127.0.0.1:35432/dipper",
    );
    expect(log).toContain(
      `-p ${project} -f compose.yaml -f stack/acme.compose.yaml down --volumes`,
    );
    expect(log).toContain(`image rm ${image}`);
    expect(log).toContain(`--label org.dipper.test-run=${project} --tag ${image}`);
    expect(log).toContain(`container ls -aq --filter label=org.dipper.test-run=${project}`);
    expect(log).toContain("container rm -f leftover-test-container");
    expect(existsSync(acme)).toBe(false);
    return { project, acme };
  });
  expect(resources[0]?.acme).not.toBe(resources[1]?.acme);
  expect(resources[0]?.project).not.toBe(resources[1]?.project);
});

it("gives experiments a fresh stack and pins a local socket for both stack and sandbox", async () => {
  const args = ["--experiment", "sample.yaml"];
  const run = start("experiment", {}, args);
  expect(await run.ended).toBe(0);
  expect(await run.log()).toContain(
    "experiment unix:///var/run/docker.sock http://127.0.0.1:34000/cubejs-api/v1 sample.yaml",
  );
  const remote = start("remote", { ENDPOINT: "ssh://elsewhere" }, args);
  expect(await remote.ended).not.toBe(0);
  expect(await remote.log()).not.toContain(" up ");
});
it("tears down a partially started project and returns the startup failure", async () => {
  const run = start("failed", { UP_EXIT: "23" });
  expect(await run.ended).toBe(23);
  expect(await run.log()).toContain("down --volumes");
});

it("stops the running test and tears down the project on interruption", async () => {
  const run = start("signal", { WAIT: "yes" });
  try {
    await once(run.child.stdout, "data");
  } finally {
    run.child.kill("SIGTERM");
  }
  expect(await run.ended).toBe(143);
  expect(await run.log()).toContain("down --volumes");
});
