// The web server's heap from outside, through Node's inspector (node --inspect on the server).
import { closeSync, openSync, writeSync } from "node:fs";

export async function inspect(port = 9229) {
  const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const waiting = new Map();
  const listeners = new Set();
  const settle = ({ id: of, result, error }) => {
    const done = waiting.get(of);
    waiting.delete(of);
    if (error) done?.reject(new Error(error.message));
    else done?.resolve(result);
  };
  socket.onclose = () => {
    for (const { reject } of waiting.values()) reject(new Error("The server closed its inspector."));
    waiting.clear();
  };
  const workers = new Set();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id !== undefined) return settle(message);
    const { method, params } = message;
    if (method === "NodeWorker.attachedToWorker") workers.add(params.sessionId);
    else if (method === "NodeWorker.detachedFromWorker") workers.delete(params.sessionId);
    else if (method === "NodeWorker.receivedMessageFromWorker") settle(JSON.parse(params.message));
    else for (const each of listeners) each(message);
  };
  const wait = (send) =>
    new Promise((resolve, reject) => {
      id += 1;
      waiting.set(id, { resolve, reject });
      send(id);
      const of = id;
      setTimeout(() => {
        if (waiting.delete(of)) reject(new Error("The inspector didn't answer."));
      }, 120_000).unref();
    });
  const call = (method, params = {}) =>
    wait((of) => socket.send(JSON.stringify({ id: of, method, params })));
  const callWorker = (sessionId, method, params = {}) =>
    wait((of) =>
      socket.send(JSON.stringify({
        id: of + 1e9,
        method: "NodeWorker.sendMessageToWorker",
        params: { sessionId, message: JSON.stringify({ id: of, method, params }) },
      })),
    );
  const MEMORY = `(() => { const m = process.memoryUsage(); const h = process.getBuiltinModule("v8").getHeapStatistics();
    return JSON.stringify({ rss: m.rss, used: m.heapUsed, total: m.heapTotal, external: m.external, buffers: m.arrayBuffers, limit: h.heap_size_limit, malloced: h.malloced_memory }); })()`;
  const inMb = (value) =>
    Object.fromEntries(Object.entries(JSON.parse(value)).map(([k, v]) => [k, Math.round(v / 104857.6) / 10]));
  const memory = async () => inMb((await call("Runtime.evaluate", { expression: MEMORY, returnByValue: true })).result.value);
  return {
    call,
    memory,
    evaluate: async (expression) =>
      (await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value,
    watchWorkers: async () => call("NodeWorker.enable", { waitForDebuggerOnStart: false }),
    workers: async () => {
      const all = await Promise.allSettled(
        [...workers].map(async (session) =>
          inMb((await Promise.race([
            callWorker(session, "Runtime.evaluate", { expression: MEMORY, returnByValue: true }),
            new Promise((_r, reject) => setTimeout(() => reject(new Error("slow")), 3000)),
          ])).result.value),
        ),
      );
      return all.flatMap((each) => (each.status === "fulfilled" ? [each.value] : []));
    },
    /** Full collection, twice, so what finalizers free is gone too. */
    collect: async () => {
      await call("HeapProfiler.enable");
      await call("HeapProfiler.collectGarbage");
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await call("HeapProfiler.collectGarbage");
      await call("HeapProfiler.disable");
      return memory();
    },
    snapshot: async (path) => {
      const file = openSync(path, "w", 0o600);
      const hear = ({ method, params }) => {
        if (method === "HeapProfiler.addHeapSnapshotChunk") writeSync(file, params.chunk);
      };
      listeners.add(hear);
      await call("HeapProfiler.enable");
      await call("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
      await call("HeapProfiler.disable");
      listeners.delete(hear);
      closeSync(file);
    },
    close: () => socket.close(),
  };
}
