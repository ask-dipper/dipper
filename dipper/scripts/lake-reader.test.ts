// stack/lake-reader.sh with a made-up client and Docker: what it changes in the client's .env, what
// it starts, and what it refuses. scripts/lake-reader.stack.test.ts runs it on real volumes.
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import { NODE } from "./test/node.ts";
import { tempFolder } from "./test/temp-folder.ts";

const ROOT = resolve(import.meta.dirname, "..");
const SETTINGS = [
  "# Kept as written",
  "CUBEJS_API_SECRET='made=up'",
  "DIPPER_PORT_OFFSET=5",
  "DIPPER_LAKE_VOLUME=old",
  "DIPPER_LAKE_NETWORK=shared",
  "PGPASSWORD=$literal",
  "DIPPER_READY_QUERY=probe",
];
const OTHERS = SETTINGS.filter((line) => !line.startsWith("DIPPER_LAKE_VOLUME="));

// Logs each Compose call with the volume it would mount, and fails the one named in `fails`.
const DOCKER = `#!/usr/bin/env bash
echo "$1 $2 \${DIPPER_LAKE_VOLUME:-}" >>"$HOME/calls"
[[ $2 != "$(cat "$HOME/fails")" ]]
`;

async function madeUpClient() {
  const home = await tempFolder();
  const dir = join(home, "sample");
  const bucketKey = join(home, "reader.json");
  await mkdir(join(dir, "model"), { recursive: true });
  execFileSync("git", ["init", "--quiet", dir]);
  await writeFile(join(dir, "cube.js"), "");
  await writeFile(join(dir, ".gitignore"), ".env\n");
  await writeFile(join(dir, "dipper.env"), `DIPPER_HOST=${hostname()}\n`);
  await writeFile(join(dir, ".env"), `${SETTINGS.join("\n")}\n`, { mode: 0o600 });
  await writeFile(bucketKey, "{}", { mode: 0o600 });
  await writeFile(join(home, "docker"), DOCKER, { mode: 0o700 });
  await writeFile(join(home, "fails"), "");
  await writeFile(join(home, "calls"), "");
  return {
    dir,
    bucketKey,
    fail: async (call: string) => writeFile(join(home, "fails"), call),
    settings: async () => readFile(join(dir, ".env"), "utf8"),
    /** The Docker calls since the last look. */
    calls: async () => {
      const lines = await readFile(join(home, "calls"), "utf8");
      await writeFile(join(home, "calls"), "");
      return lines.split("\n").slice(0, -1);
    },
    move: (...args: string[]) => {
      const { status, stdout, stderr } = spawnSync("bash", ["stack/lake-reader.sh", ...args], {
        cwd: ROOT,
        env: {
          PATH: [home, "/usr/bin", "/bin", resolve(NODE, "..")].join(":"),
          HOME: home,
          DIPPER_ENV_FILE: "/dev/null",
          DIPPER_CLIENT_DIR: dir,
        },
        encoding: "utf8",
      });
      return { status, text: stdout + stderr };
    },
  };
}

const reader = (root: string, volume: string, key: string) => [
  `DUCKLAKE_DATA_PATH=${root}`,
  `DIPPER_LAKE_VOLUME=${volume}`,
  `DIPPER_LAKE_READER_SETTINGS_HOST_PATH=${key}`,
];
const file = (lines: readonly string[]) => `${lines.join("\n")}\n`;
const onDisk = file([...OTHERS, ...reader("", "restored", "")]);
const DISK_CALLS = ["volume inspect restored", "compose run restored", "compose up restored"];

describe("stack/lake-reader.sh", () => {
  it("moves Cube to a bucket and back, changing only the reader's settings", async () => {
    const client = await madeUpClient();
    expect(client.move("bucket", "s3://fixture/data/", client.bucketKey)).toMatchObject({
      status: 0,
    });
    expect(await client.settings()).toBe(
      file([...OTHERS, ...reader("s3://fixture/data/", "", client.bucketKey)]),
    );
    expect(await client.calls()).toEqual(["compose up "]);

    // The files are checked in a container of their own before the running Cube is replaced.
    const moved = client.move("disk", "restored");
    expect(moved).toMatchObject({ status: 0 });
    expect(moved.text).not.toMatch(/made=up|literal/u);
    expect(await client.settings()).toBe(onDisk);
    expect((await stat(join(client.dir, ".env"))).mode & 0o777).toBe(0o600);
    expect(await client.calls()).toEqual(DISK_CALLS);
  });

  it("switches nothing when the restored files fail their check, and then can run again", async () => {
    const client = await madeUpClient();
    await client.fail("run");
    const refused = client.move("disk", "restored");
    expect(refused.status).toBe(1);
    expect(refused.text).toContain("Cube still uses its old settings");
    expect(await client.settings()).toBe(file(SETTINGS));
    expect(await client.calls()).toEqual(DISK_CALLS.slice(0, 2));

    await client.fail("");
    expect(client.move("disk", "restored").status).toBe(0);
    expect(await client.settings()).toBe(onDisk);
  });

  it("finishes a switch that stopped before Cube was ready, and repeats a finished one", async () => {
    const client = await madeUpClient();
    await client.fail("up");
    const stopped = client.move("disk", "restored");
    expect(stopped.status).toBe(1);
    expect(stopped.text).toContain("run this again");
    expect(await client.settings()).toBe(onDisk);
    await client.calls();

    await client.fail("");
    for (const step of ["finish", "repeat"]) {
      expect({ step, status: client.move("disk", "restored").status }).toEqual({ step, status: 0 });
      expect(await client.settings()).toBe(onDisk);
      expect(await client.calls()).toEqual(DISK_CALLS);
    }
  });

  it("refuses a target it can't use before touching anything", async () => {
    const client = await madeUpClient();
    expect(client.move("bucket", "invalid", client.bucketKey).status).toBe(2);
    expect(client.move("disk").text).toContain("Usage:");
    await chmod(client.bucketKey, 0o644);
    expect(client.move("bucket", "s3://fixture/data/", client.bucketKey).status).toBe(2);
    expect(await client.calls()).toEqual([]);
    await client.fail("inspect");
    expect(client.move("disk", "missing").status).not.toBe(0);
    expect(await client.calls()).toEqual(["volume inspect missing"]);
    expect(await client.settings()).toBe(file(SETTINGS));
  });
});
