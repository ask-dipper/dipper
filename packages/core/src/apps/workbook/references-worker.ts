import { parentPort, workerData } from "node:worker_threads";
import { CommandError } from "../../errors.ts";
import { formulaUpdates } from "./formula-updates.ts";

try {
  parentPort?.postMessage(formulaUpdates(workerData));
} catch (error) {
  if (!(error instanceof CommandError)) {
    throw error;
  }
  parentPort?.postMessage({ problem: error.message });
}
