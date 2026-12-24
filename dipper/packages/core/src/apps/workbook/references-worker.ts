import { parentPort } from "node:worker_threads";
import { CommandError } from "../../errors.ts";
import { formulaUpdates } from "./formula-updates.ts";
import { nextJob } from "./job.ts";

const change = await nextJob();
try {
  parentPort?.postMessage(formulaUpdates(change));
} catch (error) {
  if (!(error instanceof CommandError)) {
    throw error;
  }
  parentPort?.postMessage({ problem: error.message });
}
