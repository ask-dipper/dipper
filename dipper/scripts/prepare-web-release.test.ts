// What a pinned release's first start and its later restarts run (stack/prepare-web-release.sh).
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { ROOT } from "./checks/files.ts";

const CARGO = "packages/core/native/Cargo.toml";
const DOWNLOAD = "packages/core/src/native/download.ts";
let work: string;
let release: string;

function run(command: string, ...args: string[]) {
  return spawnSync(command, args, {
    cwd: work,
    encoding: "utf8",
    env: { HOME: work, PATH: `${join(work, "bin")}:/usr/bin:/bin` },
  });
}

function script(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${text}\n`);
  chmodSync(path, 0o755);
}

/** A checkout of a release with these files, whose pnpm only notes what it was asked to run. */
function checkout(...files: string[]): void {
  const folder = join(release, "dipper");
  script(join(folder, "stack/check-web-build.sh"), "exit 0");
  for (const file of files) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), "");
  }
  const git = (...args: string[]) => run("git", "-C", release, ...args);
  git("init", "--quiet");
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "Release");
}

function prepare(): { status: number | null; ran: string[] } {
  const log = join(work, "ran");
  writeFileSync(log, "");
  const commit = run("git", "-C", release, "rev-parse", "HEAD").stdout.trim();
  const { status } = run(
    "bash",
    join(ROOT, "stack/prepare-web-release.sh"),
    release,
    commit,
    "v1.0.0",
  );
  return { status, ran: readFileSync(log, "utf8").trim().split("\n") };
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-prepare-"));
  release = join(work, "release");
  // Getting the library or the browser fails, as it does without a network.
  const line = `echo "$*" >> "${work}/ran"; [ "$*" != setup:native ] && [ "$*" != "${BROWSER}" ]`;
  script(join(work, "bin/pnpm"), line);
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

const INSTALL = "install --frozen-lockfile";
const BROWSER = "--filter @dipper/core exec playwright install chromium-headless-shell";
const BUILD = "--filter @dipper/ui build";

test("a restart tries again for the native library without building the web app again", () => {
  checkout(CARGO, DOWNLOAD);
  expect(prepare()).toEqual({ status: 0, ran: [INSTALL, "setup:native", BROWSER, BUILD] });
  expect(prepare()).toEqual({ status: 0, ran: [INSTALL, "setup:native", BROWSER] });
});

test("an older release builds the library once, and only where Rust is installed", () => {
  checkout(CARGO);
  script(join(work, "bin/cargo"), "exit 0");
  expect(prepare()).toEqual({ status: 0, ran: [INSTALL, BROWSER, "setup:native", BUILD] });
  expect(prepare()).toEqual({ status: 0, ran: [INSTALL, BROWSER] });
});
