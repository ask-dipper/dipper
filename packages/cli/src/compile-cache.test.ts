// The folder Node keeps compiled code in. Node runs what it finds there, so both places that name
// it, this package and stack/client.sh, must refuse one that another account can write to.
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it, onTestFinished } from "bun:test";
import { compileCacheDir } from "./compile-cache.ts";

const CLIENT = resolve(import.meta.dirname, "../../../stack/client.sh");

async function emptyHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "dipper-home-"));
  onTestFinished(async () => rm(home, { recursive: true, force: true }));
  return home;
}

/** What stack/client.sh gives the command it runs, or undefined when it leaves the setting out. */
function fromStack(home: string, name = "NODE_COMPILE_CACHE", env = {}): string | undefined {
  const { stdout } = spawnSync("bash", [CLIENT, "printenv", name], {
    env: { PATH: "/usr/bin:/bin", HOME: home, DIPPER_ENV_FILE: "/dev/null", ...env },
    encoding: "utf8",
  });
  return stdout === "" ? undefined : stdout.trim();
}

describe.each([
  ["the launcher", (home: string) => compileCacheDir(home)],
  ["stack/client.sh", (home: string) => fromStack(home)],
])("the compile cache from %s", (_name, cacheDir) => {
  it("is a folder only this account can open", async () => {
    const home = await emptyHome();
    const folder = join(home, ".dipper/cache/node");
    expect(cacheDir(home)).toBe(folder);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    expect(cacheDir(home)).toBe(folder);
  });

  it.each([".dipper", ".dipper/cache", ".dipper/cache/node"])(
    "is off when others can write to %s",
    async (path) => {
      const home = await emptyHome();
      await mkdir(join(home, ".dipper/cache/node"), { recursive: true });
      for (const mode of [0o770, 0o707]) {
        await chmod(join(home, path), mode);
        expect(cacheDir(home)).toBeUndefined();
      }
      await chmod(join(home, path), 0o700);
      expect(cacheDir(home)).toBeDefined();
    },
  );

  it("is off when its folder is a link, or can't be made", async () => {
    const linked = await emptyHome();
    await mkdir(join(linked, "elsewhere"));
    await mkdir(join(linked, ".dipper/cache"), { recursive: true });
    await symlink(join(linked, "elsewhere"), join(linked, ".dipper/cache/node"));
    expect(cacheDir(linked)).toBeUndefined();

    const blocked = await emptyHome();
    await writeFile(join(blocked, ".dipper"), "a file");
    expect(cacheDir(blocked)).toBeUndefined();
  });
});

it("stack/client.sh keeps a compile cache and thread count the person set", async () => {
  const home = await emptyHome();
  const own = { NODE_COMPILE_CACHE: "/srv/cache", UV_THREADPOOL_SIZE: "8" };
  expect(fromStack(home, "NODE_COMPILE_CACHE", own)).toBe("/srv/cache");
  expect(fromStack(home, "UV_THREADPOOL_SIZE", own)).toBe("8");
  expect(fromStack(home, "UV_THREADPOOL_SIZE")).toBe("16");
});
