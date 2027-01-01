// When `pnpm acme` loads Acme's data again and when it keeps what is there, with stand-ins for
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
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "warehouse.duckdb"), "data");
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
      if (name === at) {
        await during();
      }
      return name === "seed" ? status : 0;
    },
  });
}

const ALL = ["seed", "dbt"];

describe("refreshAcme", () => {
  it("loads again when the warehouse file is gone", async () => {
    await again();
    await rm(join(folder, "warehouse.duckdb"));
    expect(await again()).toEqual(ALL);
  });

  it("never treats a failed run as current, even over a lake that was", async () => {
    await again();
    failing = "dbt";
    expect(await refreshAcme({ root, files, folder, now: NOON, fresh: true, run })).toBe(3);
    expect(existsSync(join(folder, "warehouse.duckdb"))).toBe(true);
    failing = "seed";
    expect(await again()).toEqual(["seed"]);
    failing = undefined;
    expect(await again()).toEqual(ALL);
  });

  // Two worktrees may both run pnpm stack over the one lake. In both tests one load ends well
  // while another, which is stopped as it fills the lake, is under way.
  it("never takes a lake as current when another load finished as this one began", async () => {
    const stopped = await overlapping("seed", {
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
