// Code runs in Docker containers (concept/sandbox.md#security): one per run, with no network, as a
// user with no privileges, on a read-only image with one small scratch folder, removed when the
// run ends. The pipe to Dipper is the container's standard input and output, so a run needs no
// network at all. With a runtime set, such as gVisor's runsc, the container runs under it.
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { CONTAINER } from "./limits.ts";
import type { Sandbox, SandboxProcess } from "./sandbox.ts";

/** Where code runs: the image with Python and Dipper's module, and the runtime to run it under. */
export interface SandboxConfig {
  readonly image: string;
  readonly runtime?: string | undefined;
}

/** The `docker run` arguments for one run's container, named so it can be killed. */
export function dockerArgs({ image, runtime }: SandboxConfig, name: string): string[] {
  return [
    "run",
    "--rm",
    "--interactive",
    `--name=${name}`,
    "--network=none",
    "--read-only",
    `--tmpfs=/tmp:rw,noexec,nosuid,size=${CONTAINER.scratch}`,
    "--user=65534:65534",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    `--cpus=${String(CONTAINER.cpus)}`,
    `--memory=${CONTAINER.memory}`,
    `--memory-swap=${CONTAINER.memory}`,
    `--pids-limit=${String(CONTAINER.pids)}`,
    ...(runtime === undefined ? [] : [`--runtime=${runtime}`]),
    "--",
    image,
  ];
}

/** Removes any container that appeared after `docker kill` missed it. */
function forceRemove(docker: string, name: string): void {
  spawn(docker, ["rm", "-f", name], { stdio: "ignore" }).on("error", () => {
    // Docker itself couldn't be started; nothing left to remove through it.
  });
}

/** Stops the container by name; if `docker kill` fails, kills the client and removes by name. */
function stopContainer(docker: string, name: string, child: ChildProcess): void {
  const kill = spawn(docker, ["kill", name], { stdio: "ignore" });
  kill.on("error", () => {
    child.kill("SIGKILL");
  });
  kill.on("exit", (code) => {
    if (code !== 0) {
      child.kill("SIGKILL");
      forceRemove(docker, name);
    }
  });
}

/** Runs each code run in a fresh Docker container from the image. */
export function dockerSandbox(config: SandboxConfig, docker = "docker"): Sandbox {
  return {
    start: (): SandboxProcess => {
      const name = `dipper-run-${randomUUID()}`;
      const child = spawn(docker, dockerArgs(config, name), { stdio: "pipe" });
      let stopped = false;
      // A run that can't start, such as with no Docker, ends its output, and the run says why.
      child.on("error", () => {
        child.stdout.destroy();
      });
      return {
        stdin: child.stdin,
        stdout: child.stdout,
        stderr: child.stderr,
        stop: () => {
          if (stopped) {
            return;
          }
          stopped = true;
          child.stdin.end();
          // Ending the docker client leaves its container running, so the container is killed by name.
          if (child.exitCode === null) {
            stopContainer(docker, name, child);
          }
        },
      };
    },
  };
}
