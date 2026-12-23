// `pnpm acme`: fills Acme's lake with made-up orders up to now and builds its marts, about 95
// seconds of work. It keeps a lake that this day's data already filled from the same fixture, so
// a repeat `pnpm stack` starts in seconds. `--fresh` loads it anyway.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { repoFiles, ROOT } from "./checks/files.ts";

export interface Step {
  readonly name: "extensions" | "seed" | "dbt";
  /** Where it runs, from the repo's root. */
  readonly cwd: string;
  readonly command: readonly [string, ...string[]];
}

interface Refresh {
  readonly root: string;
  /** The files that decide what the lake holds, relative to the root. */
  readonly files: readonly string[];
  /** The lake's folder, such as ~/.dipper/acme. */
  readonly folder: string;
  readonly now: Date;
  readonly fresh: boolean;
  /** Runs one step and returns its exit status. */
  readonly run: (step: Step) => number | Promise<number>;
}

/** Writes a date as 2026-03-10. */
const NEW_YORK = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

const UV = ["uv", "run", "--locked", "--group", "acme"] as const;

function stepsFor(folder: string): Step[] {
  const lake = [
    `DIPPER_DUCKLAKE_CATALOG=${join(folder, "catalog.duckdb")}`,
    `DIPPER_LAKE_DATA_PATH=${join(folder, "data")}`,
  ];
  return [
    // Quick when they are there. An install without a network goes on without them.
    { name: "extensions", cwd: ".", command: ["bash", "scripts/setup-duckdb.sh"] },
    {
      name: "seed",
      cwd: "fixtures/client/generator",
      command: [...UV, "python", "-m", "acme_seed.load", folder],
    },
    {
      name: "dbt",
      cwd: "fixtures/client/transform",
      command: [
        "env",
        ...lake,
        ...UV,
        "dbt",
        "build",
        "--quiet",
        "--target-path",
        join(folder, "dbt"),
      ],
    },
  ];
}

/**
 * What the lake's contents depend on. The generator ends its orders on New York's date and its
 * catalog on UTC's, so a new day in either one needs a new load.
 */
async function stampOf({ root, files, now }: Refresh): Promise<string> {
  const hash = createHash("sha256");
  for (const path of files.toSorted()) {
    const content = createHash("sha256").update(await readFile(join(root, path)));
    hash.update(`${path}\0${content.digest("hex")}\0`);
  }
  const newYork = NEW_YORK.format(now);
  return `${hash.digest("hex")} ${newYork} ${now.toISOString().slice(0, 10)}\n`;
}

/** Whether the stamp file is there and says exactly this. */
async function says(file: string, stamp: string): Promise<boolean> {
  return existsSync(file) && (await readFile(file, "utf8")) === stamp;
}

/** Loads the lake unless it is current, and returns the exit status. */
export async function refreshAcme(refresh: Refresh): Promise<number> {
  const { folder, fresh, run } = refresh;
  const file = join(folder, "data.stamp");
  const parts = [join(folder, "catalog.duckdb"), join(folder, "data")];
  const stamp = await stampOf(refresh);
  if (!fresh && parts.every((path) => existsSync(path)) && (await says(file, stamp))) {
    console.log("Acme's data is already up to date. pnpm acme --fresh loads it again.");
    return 0;
  }
  // Until this run ends well, the file holds a mark of its own, so the next run starts over if this
  // one fails or is stopped. Another worktree may load the same lake meanwhile. Then the mark is no
  // longer this run's, and neither run may call the other's half-loaded lake current.
  const mark = `loading ${randomUUID()}\n`;
  await mkdir(folder, { recursive: true });
  await writeFile(file, mark);
  for (const step of stepsFor(folder)) {
    if (!(await says(file, mark))) {
      await rm(file, { force: true });
    }
    const status = await run(step);
    if (status !== 0) {
      return status;
    }
  }
  if (await says(file, mark)) {
    await writeFile(file, stamp);
  }
  return 0;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { fresh: { type: "boolean", default: false } },
  });
  const [folder] = positionals;
  if (folder === undefined) {
    throw new Error("Name the folder for Acme's lake.");
  }
  process.exitCode = await refreshAcme({
    root: ROOT,
    // Uncommitted and untracked files too, but not what git ignores, such as dbt's output.
    files: repoFiles().filter((path) => path === "uv.lock" || path.startsWith("fixtures/client/")),
    folder: resolve(folder),
    now: new Date(),
    fresh: values.fresh,
    run: ({ cwd, command: [program, ...args] }) => {
      const child = spawnSync(program, args, { cwd: join(ROOT, cwd), stdio: "inherit" });
      if (child.error !== undefined) {
        throw child.error;
      }
      return child.status ?? 1;
    },
  });
}
