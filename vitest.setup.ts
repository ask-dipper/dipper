// Tests run offline. Any connection to another machine fails, so no test depends on a real API.
// Every TCP and TLS client in Node, including fetch, connects through net.Socket.
import { Socket } from "node:net";
import { afterAll, vi } from "vitest";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", "::"]);

// Reads the host from any form of Socket#connect: (options), (port, host), or the array of
// arguments Node passes internally. A string first argument is a local IPC path.
function hostOf(args: readonly unknown[]): string | undefined {
  const [first, second] = args;
  if (Array.isArray(first)) {
    return hostOf(first);
  }
  if (typeof first === "number") {
    return typeof second === "string" ? second : "localhost";
  }
  if (typeof first !== "object" || first === null) {
    return undefined;
  }
  if ("path" in first && typeof first.path === "string") {
    return undefined;
  }
  return "host" in first && typeof first.host === "string" ? first.host : "localhost";
}

const connect: unknown = Reflect.get(Socket.prototype, "connect");
if (typeof connect !== "function") {
  throw new TypeError("net.Socket has no connect method to guard.");
}
Socket.prototype.connect = function offlineConnect(this: Socket, ...args: unknown[]) {
  const host = hostOf(args);
  if (host !== undefined && !LOCAL_HOSTS.has(host) && !host.endsWith(".localhost")) {
    throw new Error(`Tests run offline, but this test tried to connect to ${host}.`);
  }
  Reflect.apply(connect, this, args);
  return this;
};

// Most test files share a worker with the files before them (vitest.config.ts). A file that
// switched to fake timers and didn't switch back would leave them on for the next file.
afterAll(() => {
  vi.useRealTimers();
});
