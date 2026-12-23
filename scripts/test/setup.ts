import "./matchers.ts";
import { restoreStubs } from "./stubs.ts";
// Bun's fetch bypasses node:net. Guard both paths, including in browser tests.
import { Socket } from "node:net";
import { afterEach, afterAll, setDefaultTimeout, setSystemTime, vi } from "bun:test";
import { readFileSync } from "node:fs";
import { clearInterval, setInterval } from "node:timers";

// Load Bun's test and runtime types without changing the Node globals used by Dipper.
declare global {
  interface ImportMetaEnv {
    CI?: string;
  }
}

Bun.env.TZ = "America/New_York";
Bun.env.CI = "1";
// A developer's own AI keys must not decide whether chat is on in a test.
Bun.env["ANTHROPIC_API_KEY"] = "";
Bun.env["OPENAI_API_KEY"] = "";

const path = Bun.main;
if (path.endsWith(".stack.test.ts")) {
  setDefaultTimeout(30_000);
} else if (/\b(openChat|watchedChat|testAgent)\(/.test(readFileSync(path, "utf8"))) {
  setDefaultTimeout(15_000);
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "::"]);

function checkHost(host: string | undefined): void {
  if (host !== undefined && !LOCAL_HOSTS.has(host) && !host.endsWith(".localhost")) {
    throw new Error(`Tests run offline, but this test tried to connect to ${host}.`);
  }
}

// Socket#connect takes options, a port and host, or an array of either. A path is local IPC.
function hostOf(args: readonly unknown[]): string | undefined {
  const [first, second] = args;
  if (Array.isArray(first)) {
    return hostOf(first);
  }
  if (typeof first === "number") {
    return typeof second === "string" ? second : "localhost";
  }
  if (
    typeof first !== "object" ||
    first === null ||
    ("path" in first && typeof first.path === "string")
  ) {
    return undefined;
  }
  return "host" in first && typeof first.host === "string" ? first.host : "localhost";
}

const connect: unknown = Reflect.get(Socket.prototype, "connect");
if (typeof connect !== "function") {
  throw new TypeError("net.Socket has no connect method to guard.");
}
Socket.prototype.connect = function offlineConnect(this: Socket, ...args: unknown[]) {
  checkHost(hostOf(args));
  Reflect.apply(connect, this, args);
  return this;
};

const request = globalThis.fetch;
globalThis.fetch = Object.assign(async function offlineFetch(...args: Parameters<typeof request>) {
  const [input, init] = args;
  const url = new URL(input instanceof Request ? input.url : input, "http://localhost");
  try {
    checkHost(url.hostname);
  } catch (cause) {
    throw new TypeError("fetch failed", { cause });
  }
  // A redirect followed inside Bun would skip checkHost. Leave manual redirects
  // visible so the caller can make a second, guarded request.
  const mode = init?.redirect ?? (input instanceof Request ? input.redirect : undefined);
  return request(input, { ...init, redirect: mode === "manual" ? "manual" : "error" });
}, request);

// Bun runs each file in a new global. Check each worker's JavaScript heap during long
// tests and at every test boundary, including when the test has faked the global timers.
const HEAP_LIMIT = 2 * 1024 ** 3;
function checkHeap(): void {
  if (process.memoryUsage().heapUsed > HEAP_LIMIT) {
    Bun.gc(true);
    if (process.memoryUsage().heapUsed > HEAP_LIMIT) {
      throw new Error("A test worker exceeded its 2 GiB heap limit.");
    }
  }
}
const monitor = setInterval(checkHeap, 500).unref();

afterEach(() => {
  checkHeap();
  vi.restoreAllMocks();
  restoreStubs();
  vi.clearAllMocks();
});

afterAll(() => {
  clearInterval(monitor);
  vi.useRealTimers();
  setSystemTime();
});
