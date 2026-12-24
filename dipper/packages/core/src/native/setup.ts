// What pnpm setup:native does: puts the optional library for this machine where the server and the
// CLI look for it. They read everything in TypeScript without it, so not getting it is no failure.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { installPrebuilt } from "./download.ts";
import { crate, nativeFile, sourceHash, target } from "./file.ts";
import { loads } from "./try-load.ts";

/** What the native workflow builds. Linux needs glibc 2.28, as Node itself does. */
export const PLATFORMS = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"];

const Glibc = Type.Object({ header: Type.Object({ glibcVersionRuntime: Type.String() }) });

/** Whether the workflow builds for this machine. Alpine and other musl systems name no glibc. */
export function isBuiltFor(platform: string, report: () => unknown): boolean {
  return (
    PLATFORMS.includes(platform) && (!platform.startsWith("linux") || Value.Check(Glibc, report()))
  );
}

function hasCargo(): boolean {
  // Rustup's cargo also answers when it has no toolchain, but fails.
  return spawnSync("cargo", ["--version"], { stdio: "ignore" }).status === 0;
}

function build(file: string): void {
  const options = ["--locked", "--release", "--target-dir", target];
  for (const command of ["test", "build"]) {
    execFileSync("cargo", [command, ...options], { cwd: crate, stdio: "inherit" });
  }
  const library =
    process.platform === "win32"
      ? "dipper_cube.dll"
      : process.platform === "darwin"
        ? "libdipper_cube.dylib"
        : "libdipper_cube.so";
  const temporary = `${file}.${String(process.pid)}`;
  copyFileSync(join(target, "release", library), temporary);
  renameSync(temporary, file);
}

/** The steps on this machine. */
export interface Machine {
  readonly isBuiltFor: () => boolean;
  readonly loads: (file: string) => boolean;
  readonly install: (file: string) => Promise<void>;
  readonly hasCargo: () => boolean;
  readonly build: (file: string) => void;
}

const here: Machine = {
  isBuiltFor: () =>
    isBuiltFor(`${process.platform}-${process.arch}`, () => process.report.getReport()),
  loads,
  install: async (file) => installPrebuilt(file, sourceHash()),
  hasCargo,
  build,
};

/** Why the prebuilt library isn't installed, or undefined once it is. */
async function problemInstalling(file: string, machine: Machine): Promise<string | undefined> {
  if (!machine.isBuiltFor()) {
    return "There is no prebuilt library for this system.";
  }
  try {
    await machine.install(file);
    return undefined;
  } catch (error) {
    return `No prebuilt library was installed: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * `build` always uses Cargo, and fails when it does. `prebuilt` never uses it. Without either, a
 * machine with Rust builds what it can't download.
 */
export async function setupNative(
  only: "build" | "prebuilt" | undefined,
  say: (line: string) => void,
  file = nativeFile(),
  machine = here,
): Promise<void> {
  if (only === "build") {
    machine.build(file);
    return;
  }
  if (existsSync(file) && machine.loads(file)) {
    say("The native library is ready.");
    return;
  }
  const problem = await problemInstalling(file, machine);
  if (problem === undefined) {
    say("Installed the prebuilt native library.");
  } else if (only !== "prebuilt" && machine.hasCargo()) {
    say(`${problem} Building it with Cargo.`);
    machine.build(file);
  } else {
    say(`Using the TypeScript readers. ${problem}`);
  }
}
