// Runs every scenario on a server and a Cube that have just started, then the growth load:
//   node scripts/memory/measure.ts <folder> [--growth <minutes>]
// The folder must hold the sampler's samples.jsonl already growing (README.md).
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Dipper } from "./dipper.ts";
import { startModel } from "./model.ts";
import { everyday, SCENARIOS, type Scenario } from "./scenarios.ts";

/** Long enough for a finished job's processes to end and the server to collect its garbage. */
const SETTLE_MS = 20_000;
/** What idle and after_load are the means of. */
const LOOK_MS = 10_000;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { growth: { type: "string", default: "0" } },
});
const folder = positionals[0] ?? ".";
const log = join(folder, "web.log");

async function phase(scenario: string, name: string, work: () => Promise<unknown>): Promise<void> {
  const start = Date.now();
  await work();
  const line = { scenario, phase: name, start, end: Date.now() };
  appendFileSync(join(folder, "phases.jsonl"), `${JSON.stringify(line)}\n`);
  console.log(`${scenario}: ${name}, ${String(Math.round((line.end - start) / 1000))} s`);
}

async function measure({ name, setup, work }: Scenario): Promise<void> {
  const dipper = await Dipper.start(log);
  try {
    await setup?.(dipper);
    await delay(SETTLE_MS);
    await phase(name, "idle", async () => delay(LOOK_MS));
    await phase(name, "work", async () => work(dipper));
    await delay(SETTLE_MS);
    await phase(name, "after_load", async () => delay(LOOK_MS));
  } finally {
    await dipper.stop();
  }
}

async function grow(minutes: number): Promise<void> {
  const until = Date.now() + minutes * 60_000;
  const work = async (dipper: Dipper): Promise<void> => {
    while (Date.now() < until) {
      await everyday(dipper);
      await delay(2000);
    }
  };
  await measure({ name: "growth", work });
}

const model = startModel();
const failed: string[] = [];
for (const scenario of SCENARIOS) {
  try {
    await measure(scenario);
  } catch (error) {
    // The others still run, and the job fails at the end.
    console.error(scenario.name, error);
    failed.push(scenario.name);
  }
}
if (Number(values.growth) > 0) {
  await grow(Number(values.growth));
}
model.close();
if (failed.length > 0) {
  throw new Error(`These failed: ${failed.join(", ")}. The server's log is in the artifact.`);
}
