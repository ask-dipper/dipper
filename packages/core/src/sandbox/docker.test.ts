import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readConfig } from "../config.ts";
import { converse } from "./converse.ts";
import { dockerArgs, dockerSandbox } from "./docker.ts";

const BASE = { DIPPER_REPO: "/repo", DIPPER_CUBE_URL: "http://cube", DIPPER_CUBE_SECRET: "s" };

/** Writes an executable fake `docker` script that logs each invocation and fails `kill`. */
async function fakeDockerFailingKill(dir: string): Promise<{ docker: string; logFile: string }> {
  const docker = join(dir, "docker");
  const logFile = join(dir, "calls.log");
  await writeFile(
    docker,
    [
      "#!/usr/bin/env bash",
      `printf '%s\\n' "$*" >> "${logFile}"`,
      'case "$1" in',
      "  run) exec sleep 60 ;;",
      "  kill) exit 1 ;;",
      "  rm) exit 0 ;;",
      "esac",
      "",
    ].join("\n"),
    "utf8",
  );
  await chmod(docker, 0o755);
  return { docker, logFile };
}

/** Polls until `predicate` returns true or `ms` elapses. */
async function waitUntil(predicate: () => Promise<boolean>, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("code runs in Docker", () => {
  it("run each container with no network, read-only, as nobody, within the limits", () => {
    expect(dockerArgs({ image: "dipper-sandbox:local", runtime: "runsc" }, "dipper-run-1")).toEqual(
      [
        "run",
        "--rm",
        "--interactive",
        "--name=dipper-run-1",
        "--network=none",
        "--read-only",
        "--tmpfs=/tmp:rw,noexec,nosuid,size=64m",
        "--user=65534:65534",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--cpus=2",
        "--memory=2g",
        "--memory-swap=2g",
        "--pids-limit=64",
        "--runtime=runsc",
        "--",
        "dipper-sandbox:local",
      ],
    );
    expect(dockerArgs({ image: "img" }, "n")).not.toContain("--runtime=runsc");
  });

  const localDocker = {
    ...BASE,
    DIPPER_WEB_URL: "http://127.0.0.1:5173",
    DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local",
    DIPPER_SANDBOX_ALLOW_NO_RUNTIME: "1",
  };

  it("limits Docker without a kernel sandbox to local development", () => {
    expect(readConfig(localDocker).sandbox).toEqual({ image: localDocker.DIPPER_SANDBOX_IMAGE });
    expect(readConfig(localDocker, { development: false }).sandbox).toBeUndefined();
  });

  it("disables the development exception on public and remote servers", () => {
    const hosted = { ...localDocker, DIPPER_PUBLIC_URL: "https://app.example.org" };
    expect(readConfig(hosted).sandbox).toBeUndefined();
    expect(readConfig({ ...hosted, DIPPER_SANDBOX_ALLOW_NO_RUNTIME: "0" }).sandbox).toBeUndefined();
    expect(
      readConfig({ ...localDocker, DIPPER_WEB_URL: "https://app.example.org" }).sandbox,
    ).toBeUndefined();
    expect(readConfig({ ...hosted, DIPPER_SANDBOX_RUNTIME: "runsc" }).sandbox).toEqual({
      image: localDocker.DIPPER_SANDBOX_IMAGE,
      runtime: "runsc",
    });
  });

  it("keeps ordinary Docker runtimes out of hosted code runs", () => {
    for (const runtime of ["runc", "io.containerd.runc.v2", "default"]) {
      const env = { ...localDocker, DIPPER_SANDBOX_RUNTIME: runtime };
      expect(readConfig(env, { development: false }).sandbox).toBeUndefined();
    }
  });

  it("require a runtime unless the dev opt-in is set, and refuse option-like names", () => {
    expect(readConfig(BASE).sandbox).toBeUndefined();
    expect(() => readConfig({ ...BASE, DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local" })).toThrow(
      "DIPPER_SANDBOX_RUNTIME",
    );
    expect(() =>
      readConfig({
        ...BASE,
        DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local",
        DIPPER_SANDBOX_RUNTIME: "",
      }),
    ).toThrow("DIPPER_SANDBOX_RUNTIME");
    expect(() =>
      readConfig({
        ...BASE,
        DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local",
        DIPPER_SANDBOX_ALLOW_NO_RUNTIME: "true",
      }),
    ).toThrow("DIPPER_SANDBOX_RUNTIME");
    expect(
      readConfig({
        ...BASE,
        DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local",
        DIPPER_SANDBOX_RUNTIME: "runsc",
      }).sandbox,
    ).toEqual({ image: "dipper-sandbox:local", runtime: "runsc" });
    expect(
      readConfig({
        ...BASE,
        DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local",
        DIPPER_SANDBOX_ALLOW_NO_RUNTIME: "1",
      }).sandbox,
    ).toEqual({ image: "dipper-sandbox:local" });
    expect(() =>
      readConfig({
        ...BASE,
        DIPPER_SANDBOX_IMAGE: "--privileged",
        DIPPER_SANDBOX_RUNTIME: "runsc",
      }),
    ).toThrow("DIPPER_SANDBOX_IMAGE isn't a Docker name: --privileged");
    expect(() =>
      readConfig({ ...BASE, DIPPER_SANDBOX_IMAGE: "img", DIPPER_SANDBOX_RUNTIME: "-x" }),
    ).toThrow("DIPPER_SANDBOX_RUNTIME isn't a Docker name");
  });

  it("kills the client and removes the container by name when docker kill exits non-zero", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dipper-docker-test-"));
    try {
      const { docker, logFile } = await fakeDockerFailingKill(dir);
      const sandbox = dockerSandbox({ image: "dipper-sandbox:local", runtime: "runsc" }, docker);
      expect(
        (
          await rejectionOf(
            converse(sandbox, {
              code: "pass",
              call: async () => Promise.resolve({ ok: true, result: {} }),
              limits: { ms: 100, waitMs: 0, calls: 1, bytesIn: 1024, bytesOut: 1024 },
            }),
          )
        ).message,
      ).toMatch("The run stopped: it took longer than 0.1 seconds.");
      let lines: string[] = [];
      await waitUntil(async () => {
        lines = (await readFile(logFile, "utf8")).trim().split("\n");
        return lines.some((line) => line.startsWith("rm -f dipper-run-"));
      });
      const killLine = lines.find((line) => line.startsWith("kill dipper-run-"));
      const rmLine = lines.find((line) => line.startsWith("rm -f dipper-run-"));
      expect(killLine).toBeDefined();
      expect(rmLine).toBe(killLine?.replace(/^kill /, "rm -f "));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
