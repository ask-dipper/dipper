// When `pnpm acme` loads Acme's lake again and when it keeps what is there, with stand-ins for
// the commands that fill it.
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, onTestFinished } from "bun:test";
import { refreshAcme, type Step } from "./acme-data.ts";

const NOON = new Date("2026-03-10T16:00:00Z");
const ORDERS = "fixtures/client/transform/models/orders.sql";

let root: string;
let folder: string;
let files: string[];
let ran: string[];
let failing: string | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dipper-acme-data-"));
  onTestFinished(async () => rm(root, { recursive: true, force: true }));
  folder = join(root, "home/acme");
  ran = [];
  failing = undefined;
  files = ["uv.lock", ORDERS];
  await mkdir(join(root, "fixtures/client/transform/models"), { recursive: true });
  await writeFile(join(root, "uv.lock"), "version = 1\n");
  await writeFile(join(root, ORDERS), "select 1\n");
});

async function run({ name }: Step): Promise<number> {
  ran.push(name);
  if (name === "seed") {
    await mkdir(join(folder, "data"), { recursive: true });
    await writeFile(join(folder, "catalog.duckdb"), "lake");
  }
  return name === failing ? 3 : 0;
}

/** Runs it once more and returns the steps that took. */
async function again({ now = NOON, fresh = false } = {}): Promise<string[]> {
  ran = [];
  await refreshAcme({ root, files, folder, now, fresh, run });
  return ran;
}

/** Loads the lake while something else happens during one step, and ends its seed with `status`. */
async function overlapping(
  at: Step["name"],
  { status, during }: { status: number; during: () => Promise<unknown> },
): Promise<number> {
  return refreshAcme({
    root,
    files,
    folder,
    now: NOON,
    fresh: true,
    run: async ({ name }) => {
      if (name !== at) {
        return name === "seed" ? status : 0;
      }
      await during();
      return 0;
    },
  });
}

const ALL = ["extensions", "seed", "dbt"];

describe("refreshAcme", () => {
  it("loads the lake the first time and keeps it the second", async () => {
    expect(await again()).toEqual(ALL);
    expect(await again()).toEqual([]);
    expect(await again({ fresh: true })).toEqual(ALL);
    expect(await again()).toEqual([]);
  });

  it("loads again after a file changes, appears or goes", async () => {
    await again();
    await writeFile(join(root, ORDERS), "select 2\n");
    expect(await again()).toEqual(ALL);
    await writeFile(join(root, "fixtures/client/hub.yaml"), "a: 1\n");
    files.push("fixtures/client/hub.yaml");
    expect(await again()).toEqual(ALL);
    files = files.filter((file) => file !== ORDERS);
    expect(await again()).toEqual(ALL);
    await writeFile(join(root, "uv.lock"), "version = 2\n");
    expect(await again()).toEqual(ALL);
    expect(await again()).toEqual([]);
  });

  it("loads again on a new day in New York and on a new day in UTC", async () => {
    await again({ now: new Date("2026-03-10T23:59:00Z") });
    // Still March 10 in New York.
    expect(await again({ now: new Date("2026-03-11T00:01:00Z") })).toEqual(ALL);
    expect(await again({ now: new Date("2026-03-11T03:59:00Z") })).toEqual([]);
    // Still March 11 in UTC.
    expect(await again({ now: new Date("2026-03-11T04:01:00Z") })).toEqual(ALL);
  });

  it("loads again when the catalog or the data files are gone", async () => {
    await again();
    await rm(join(folder, "catalog.duckdb"));
    expect(await again()).toEqual(ALL);
    await rm(join(folder, "data"), { recursive: true });
    expect(await again()).toEqual(ALL);
  });

  it("never treats a failed run as current, even over a lake that was", async () => {
    await again();
    failing = "dbt";
    expect(await refreshAcme({ root, files, folder, now: NOON, fresh: true, run })).toBe(3);
    expect(existsSync(join(folder, "catalog.duckdb"))).toBe(true);
    failing = "seed";
    expect(await again()).toEqual(["extensions", "seed"]);
    failing = undefined;
    expect(await again()).toEqual(ALL);
  });

  // Two worktrees may both run pnpm stack over the one lake. In both tests one load ends well
  // while another, which is stopped as it fills the lake, is under way.
  it("never takes a lake as current when another load finished as this one began", async () => {
    const stopped = await overlapping("extensions", {
      status: 130,
      during: async () => again({ fresh: true }),
    });
    expect(stopped).toBe(130);
    expect(await again()).toEqual(ALL);
    expect(await again()).toEqual([]);
  });

  it("never takes a lake as current when another load was stopped before this one ended", async () => {
    const finished = await overlapping("dbt", {
      status: 0,
      during: async () => {
        failing = "seed";
        await again({ fresh: true });
        failing = undefined;
      },
    });
    expect(finished).toBe(0);
    expect(await again()).toEqual(ALL);
    expect(await again()).toEqual([]);
  });
});
