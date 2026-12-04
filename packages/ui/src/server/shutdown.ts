import type { Server } from "node:http";
import { addAbortListener } from "node:events";

/** Owns the resources until SIGINT or SIGTERM, and also closes them if startup fails. */
export async function runUntilShutdown(
  start: (resources: AsyncDisposableStack, stopping: AbortSignal) => Promise<void>,
): Promise<void> {
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    await using resources = new AsyncDisposableStack();
    const stopped = new Promise<undefined>((resolve) => {
      addAbortListener(controller.signal, () => {
        resolve(undefined);
      });
    });
    await start(resources, controller.signal);
    await stopped;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

/** Stops accepting connections and gives in-flight replies a bounded time to finish. */
export async function closeServer(server: Server): Promise<void> {
  const timer = setTimeout(() => {
    server.closeAllConnections();
  }, 10_000);
  timer.unref();
  try {
    await server[Symbol.asyncDispose]();
  } finally {
    clearTimeout(timer);
  }
}
