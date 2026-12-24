import { afterEach, beforeEach, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { isBuiltFor, setupNative, type Machine } from "./setup.ts";

let folder = "";
let file = "";
let done: string[] = [];
let said: string[] = [];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "dipper-native-"));
  file = join(folder, "library.node");
  done = [];
  said = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});
const say = (line: string) => {
  said.push(line);
};

/** A machine without Rust, on which a download works. It keeps count of what it was asked to do. */
function machine(change: Partial<Machine> = {}): Machine {
  return {
    isBuiltFor: () => true,
    loads: (path) => readFileSync(path, "utf8") !== "broken",
    install: async (path) => {
      done.push("install");
      writeFileSync(path, "prebuilt");
      return Promise.resolve();
    },
    hasCargo: () => false,
    build: (path) => {
      done.push("build");
      writeFileSync(path, "built");
    },
    ...change,
  };
}
const offline = async () => Promise.reject(new Error("GitHub can't be reached."));

it("downloads the library once, and does nothing on a second run", async () => {
  await setupNative(undefined, say, file, machine({ hasCargo: () => true }));
  await setupNative(undefined, say, file, machine({ hasCargo: () => true }));
  expect(done).toEqual(["install"]);
  expect(said).toEqual(["Installed the prebuilt native library.", "The native library is ready."]);
});

it("replaces a library that no longer loads", async () => {
  writeFileSync(file, "broken");
  await setupNative(undefined, say, file, machine());
  expect(readFileSync(file, "utf8")).toBe("prebuilt");
});

it("goes on with TypeScript when there is no download and no Rust", async () => {
  await setupNative(undefined, say, file, machine({ install: offline }));
  expect(said).toEqual([
    "Using the TypeScript readers. No prebuilt library was installed: GitHub can't be reached.",
  ]);
  expect(existsSync(file)).toBeFalse();
});

it("builds with Cargo what it can't download, unless asked only to download", async () => {
  const rust = machine({ install: offline, hasCargo: () => true });
  await setupNative("prebuilt", say, file, rust);
  expect(done).toEqual([]);
  await setupNative(undefined, say, file, rust);
  expect(done).toEqual(["build"]);
});

it("doesn't try to download for a system the workflow doesn't build for", async () => {
  await setupNative(undefined, say, file, machine({ isBuiltFor: () => false }));
  expect(done).toEqual([]);
  expect(said).toEqual([
    "Using the TypeScript readers. There is no prebuilt library for this system.",
  ]);
});

it("--build builds even when a library is there, and fails when Cargo does", async () => {
  writeFileSync(file, "prebuilt");
  await setupNative("build", say, file, machine());
  expect(done).toEqual(["build"]);
  const failing = machine({
    build: () => {
      throw new Error("cargo failed");
    },
  });
  expect((await rejectionOf(setupNative("build", say, file, failing))).message).toBe(
    "cargo failed",
  );
});

it("has builds for Linux with glibc and for macOS, not for musl or Windows", () => {
  const glibc = () => ({ header: { glibcVersionRuntime: "2.28" } });
  const musl = () => ({ header: {} });
  expect(isBuiltFor("linux-x64", glibc)).toBeTrue();
  expect(isBuiltFor("linux-arm64", glibc)).toBeTrue();
  expect(isBuiltFor("linux-x64", musl)).toBeFalse();
  expect(isBuiltFor("darwin-arm64", musl)).toBeTrue();
  expect(isBuiltFor("darwin-x64", musl)).toBeTrue();
  expect(isBuiltFor("win32-x64", musl)).toBeFalse();
});
