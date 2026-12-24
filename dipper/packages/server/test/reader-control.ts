// Loaded before main.ts in a server that a test starts (node-server.ts). It ends one read worker
// each time the test asks, as a crash would.
import type { Worker } from "node:worker_threads";

const workers = new Set<Worker>();

process.on("worker", (worker) => {
  workers.add(worker);
  worker.once("exit", () => {
    workers.delete(worker);
  });
});

process.on("message", () => {
  const [worker] = workers;
  void worker?.terminate();
});
// Hearing the test must not keep the server from stopping.
process.channel?.unref();
