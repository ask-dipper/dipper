// `pnpm acme`: fills Acme's warehouse file with made-up orders up to now and builds its marts, about 95
// seconds of work. It keeps one that this day's data already filled from the same fixture, so
// a repeat `pnpm stack` starts in seconds. `--fresh` loads it anyway.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { repoFiles, ROOT } from "./checks/files.ts";

export interface Step {
  readonly name: "seed" | "dbt";
  /** Where it runs, from the repo's root. */
  readonly cwd: string;
  readonly command: readonly [string, ...string[]];
}

interface Refresh {
  readonly root: string;
  /** The files that decide what the warehouse holds, relative to the root. */
  readonly files: readonly string[];
  /** The warehouse's folder, such as ~/.dipper/acme. */
  readonly folder: string;
  readonly now: Date;
  readonly fresh: boolean;
  /** Runs one step and returns its exit status. */
  readonly run: (step: Step) => number | Promise<number>;
}

/** Writes a date as 2026-03-10. */
const NEW_YORK = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

/** Acme's data, one DuckDB file in its folder. */
const WAREHOUSE = "warehouse.duckdb";

const UV = ["uv", "run", "--locked", "--group", "acme"] as const;

function stepsFor(folder: string): Step[] {
  return [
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
        `DIPPER_ACME_WAREHOUSE=${join(folder, WAREHOUSE)}`,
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
 * What the warehouse's contents depend on. The generator's data ends on New York's date, so a new day
 * there needs a new load.
 */
async function stampOf({ root, files, now }: Refresh): Promise<string> {
  const hash = createHash("sha256");
  for (const path of files.toSorted()) {
    const content = createHash("sha256").update(await readFile(join(root, path)));
    hash.update(`${path}\0${content.digest("hex")}\0`);
  }
  return `${hash.digest("hex")} ${NEW_YORK.format(now)}\n`;
}

/** Whether the stamp file is there and says exactly this. */
async function says(file: string, stamp: string): Promise<boolean> {
  return existsSync(file) && (await readFile(file, "utf8")) === stamp;
}

/** Loads the warehouse unless it is current, and returns the exit status. */
export async function refreshAcme(refresh: Refresh): Promise<number> {
  const { folder, fresh, run } = refresh;
  const file = join(folder, "data.stamp");
  const stamp = await stampOf(refresh);
  if (!fresh && existsSync(join(folder, WAREHOUSE)) && (await says(file, stamp))) {
    console.log("Acme's data is already up to date. pnpm acme --fresh loads it again.");
    return 0;
  }
  // Until this run ends well, the file holds a mark of its own, so the next run starts over if this
  // one fails or is stopped. Another worktree may load the same file meanwhile. Then the mark is no
  // longer this run's, and neither run may call the other's half-loaded data current.
  const mark = `loading ${randomUUID()}\n`;
  await mkdir(folder, { recursive: true });
  await writeFile(file, mark);
  for (const step of stepsFor(folder)) {
    if (!(await says(file, mark))) {
      await rm(file, { force: true });
    }
    const status = await run(step);
    if (status !== 0) {
      // Another run may have called the data current before this one left it half loaded.
      await rm(file, { force: true });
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
    throw new Error("Name the folder for Acme's warehouse.");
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
