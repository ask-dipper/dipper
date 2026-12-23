// A worker's side of worker.ts: it says that its code has loaded, then waits for its one job.
import { once } from "node:events";
import { parentPort } from "node:worker_threads";

export async function nextJob(): Promise<unknown> {
  if (parentPort === null) {
    throw new Error("A job comes only to a worker.");
  }
  const job = once(parentPort, "message");
  parentPort.postMessage({ ready: true });
  const message: unknown[] = await job;
  return message[0];
}
