// `pnpm dipper host doctor <client>`: whether everything one client runs on this machine works, and
// which parts of setting it up are still to do. A container can be healthy while no job can start,
// so it starts a harmless one. It changes nothing else. With --jobs, as client:restart runs it, it
// tests only that jobs start.
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { dagsterAsk } from "@dipper/core";
import { accountOf } from "../host-setup/account.ts";
import { placesOf } from "../host-setup/layout.ts";
import { thisMachine } from "../host-setup/machine.ts";
import { runDoctor } from "../host-setup/setup.ts";
import { dagsterFindings, jobsStart, type Clock } from "./dagster.ts";
import { problem, type Finding } from "./finding.ts";
import { backup, containers, dagsterUrl, disk, runHere, updates } from "./machine.ts";
import { webFindings } from "./web.ts";

const clock: Clock = {
  now: Date.now,
  sleep: async (ms) => {
    await sleep(ms);
  },
};

const failed = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What a check found, or that it couldn't look. */
async function looked(what: string, check: Promise<Finding>): Promise<Finding> {
  return check.catch((error: unknown) => problem(`Couldn't check ${what}: ${failed(error)}`));
}

async function dagster(project: string, jobsOnly: boolean): Promise<readonly Finding[]> {
  try {
    const url = await dagsterUrl(runHere, project);
    if (url === undefined) {
      return [problem("Dagster isn't running, so no job can start.")];
    }
    return await (jobsOnly ? jobsStart : dagsterFindings)(dagsterAsk(url), clock);
  } catch (error) {
    return [problem(`Couldn't check Dagster: ${failed(error)}`)];
  }
}

const args = process.argv.slice(2);
const jobsOnly = args[0] === "--jobs";
const [dir, ...extra] = jobsOnly ? args.slice(1) : args;
if (dir === undefined || extra.length > 0) {
  console.error("Usage: pnpm dipper host doctor <client>");
  process.exit(2);
}
// Setup gives a client an account of its own, which alone can see its web app's service.
const { registry, repo } = placesOf(basename(dir));
if (process.getuid?.() === 0 && resolve(dir) === repo && existsSync(registry)) {
  const uid = Number(await thisMachine.run("id", ["-u", basename(dir)]));
  const worked = await runDoctor(accountOf(thisMachine, basename(dir), uid), basename(dir)).then(
    () => true,
    () => false,
  );
  process.exit(worked ? 0 : 1);
}
// The Compose projects client:restart names after the client's folder.
const name = basename(dir)
  .toLowerCase()
  .replaceAll(/[^a-z0-9_-]/gu, "-");
const connectors = `analytics-${name}`;
// A client whose warehouse something else loads pins no connectors, and runs none.
const loads = existsSync(join(dir, "toolkit.env"));
const findings: readonly Finding[] = jobsOnly
  ? await dagster(connectors, true)
  : [
      await looked("Dipper", containers(runHere, `dipper-${name}`, "Dipper")),
      ...(await webFindings(runHere, dir)),
      ...(loads
        ? [
            await looked("Dipper Connectors", containers(runHere, connectors, "Dipper Connectors")),
            ...(await dagster(connectors, false)),
          ]
        : []),
      await looked("the disk", disk(runHere)),
      await looked("the backup", backup(runHere, name)),
      await looked("updates", updates(runHere, name)),
    ];
const MARKS = { ok: "ok     ", problem: "PROBLEM", missing: "missing", unsure: "unsure " } as const;
for (const { level, text } of findings) {
  console.log(`${MARKS[level]}  ${text}`);
}
process.exit(findings.some(({ level }) => level === "problem") ? 1 : 0);
