// pnpm setup:native builds and tests the optional Cube page reader for this machine.
import { execFileSync } from "node:child_process";
import { copyFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { crate, nativeFile, target } from "./native-file.ts";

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
const destination = nativeFile();
const temporary = `${destination}.${String(process.pid)}`;
copyFileSync(join(target, "release", library), temporary);
renameSync(temporary, destination);
