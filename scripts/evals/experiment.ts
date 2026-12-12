import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ROOT } from "../checks/files.ts";
import { discoveryDecider } from "./discovery.ts";
import { attempt, type Factory } from "./attempt.ts";
import { historyRoot, rebuild } from "./history.ts";
import { pooled } from "./main.ts";
import { prepare, type Prepared } from "./manifest.ts";

export function stackEnvironment(): Record<string, string> {
  const bin = process.execPath.slice(0, process.execPath.lastIndexOf("/"));
  const home = homedir();
  return {
    HOME: home,
    PATH: `${ROOT}/node_modules/.bin:${bin}:${home}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    DIPPER_CLIENT_DIR: "",
    DIPPER_PORT_OFFSET: "0",
    DIPPER_ENV_FILE: "/dev/null",
    COMPOSE_DISABLE_ENV_FILE: "1",
  };
}
function stack() {
  execFileSync("bash", ["stack/client.sh", "stack/up.sh"], {
    cwd: ROOT,
    stdio: "inherit",
    timeout: 600000,
    env: stackEnvironment(),
  });
}
export async function execute(
  plan: Prepared,
  root: string,
  factory?: Factory,
  decide?: ReturnType<typeof discoveryDecider>,
): Promise<boolean> {
  const { manifest } = plan;
  const dir = join(root, randomUUID());
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest));
  const jobs = manifest.jobs.map((job) => async () => {
    const result = await attempt(plan, job, factory, undefined, decide);
    await writeFile(join(dir, `${job.id}.attempt.json`), JSON.stringify(result), { flag: "wx" });
    return result.failures.length === 0;
  });
  const passed = await pooled(jobs, manifest.experiment.concurrency);
  await rebuild(root);
  return passed.every(Boolean);
}
export async function experiment(args: string[], start = stack): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { "dry-run": { type: "boolean" } },
  });
  if (positionals.length !== 1 || positionals[0] === undefined) {
    throw new Error("Expected an experiment YAML file");
  }
  const plan = await prepare(await readFile(positionals[0], "utf8"));
  const { jobs, experiment: settings } = plan.manifest;
  console.log(
    `${settings.name}: ${String(jobs.length)} attempts, up to ${String(settings.concurrency)} at once.`,
  );
  if (values["dry-run"] === true) {
    for (const job of jobs) {
      console.log(job.id);
    }
    return 0;
  }
  const decide = discoveryDecider(settings.variants);
  start();
  const passed = await execute(plan, historyRoot, undefined, decide);
  console.log(join(historyRoot, "index.html"));
  return passed ? 0 : 1;
}
if (import.meta.main) {
  process.exit(await experiment(process.argv.slice(2)));
}
