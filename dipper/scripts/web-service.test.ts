// stack/web-service.sh, which `pnpm client:restart` runs a client's live web app with.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

const SCRIPT = fileURLToPath(new URL("../stack/web-service.sh", import.meta.url));
const HOST = "unix:///run/sandbox/docker.sock";
let work: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-web-service-"));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

/** Shares an image with a service whose daemon has the images in `has`. Returns Docker's calls. */
function share(environ: string, options: { has?: string; loads?: boolean } = {}) {
  mkdirSync(join(work, "proc/42"), { recursive: true });
  writeFileSync(join(work, "proc/42/environ"), environ);
  const docker = join(work, "docker");
  writeFileSync(
    docker,
    `#!/bin/sh
echo "$*" >>"${work}/calls"
case "$*" in
  *inspect*) [ "$5" = "${options.has ?? ""}" ] ;;
  save*) echo image ;;
  *load) cat >/dev/null; ${options.loads === false ? "exit 1" : "exit 0"} ;;
esac
`,
  );
  chmodSync(docker, 0o755);
  const { status, stderr } = spawnSync(
    "bash",
    ["-euo", "pipefail", "-c", 'source "$0"; share_sandbox_image 42 sandbox:1', SCRIPT],
    {
      encoding: "utf8",
      env: { PATH: `${work}:/usr/bin:/bin`, DIPPER_PROC_DIR: join(work, "proc") },
    },
  );
  const calls = join(work, "calls");
  return {
    status,
    stderr,
    calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").toSorted() : [],
  };
}

describe("share_sandbox_image", () => {
  const environ = `PATH=/bin\0DOCKER_HOST=${HOST}\0`;
  const inspect = `--host ${HOST} image inspect sandbox:1`;

  test("copies the image to the daemon the service runs code on", () => {
    expect(share(environ)).toEqual({
      status: 0,
      stderr: "",
      calls: [inspect, `--host ${HOST} load`, "save sandbox:1"].toSorted(),
    });
  });

  test("copies nothing the daemon already has", () => {
    expect(share(environ, { has: "sandbox:1" })).toEqual({
      status: 0,
      stderr: "",
      calls: [inspect],
    });
  });

  test("leaves a service without a daemon of its own alone", () => {
    expect(share("PATH=/bin\0")).toEqual({ status: 0, stderr: "", calls: [] });
  });

  test("fails when the daemon doesn't take the image", () => {
    const { status, stderr } = share(environ, { loads: false });
    expect(status).toBe(1);
    expect(stderr).toContain("Dipper can't run code");
  });
});
