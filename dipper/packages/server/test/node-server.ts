// The whole web server for tests, main.ts in a Node process of its own as a stack runs it, since
// read workers need Node's threads.
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { toolEnv, type readTestStack } from "@dipper/core";
import { onFreePort } from "../src/free-port.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
/** What the server signs with, for a test that calls it as the CLI does. */
export const TEST_SECRET = "a-test-secret-that-is-at-least-32-characters";
const CONTROL = new URL("./reader-control.ts", import.meta.url).href;

export interface NodeServer {
  readonly port: number;
  /** What the server logged so far, a JSON object on each line. */
  readonly log: () => string;
  /** Ends one of its read workers at once, whatever it is doing. */
  readonly endReader: () => void;
  /** Asks the server to stop, and says how it exited and after how long. */
  readonly stop: () => Promise<{ readonly code: number | null; readonly ms: number }>;
}

interface NodeServerOptions {
  readonly stack: Pick<ReturnType<typeof readTestStack>, "cube" | "databaseUrl">;
  readonly repoDir: string;
  /** No other server's, since one process owns the chats in it. */
  readonly dataDir: string;
  readonly readers: number;
  /** Where to look for a free port from. */
  readonly from: number;
}

async function until(done: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 20_000;
  while (!done()) {
    if (Date.now() > end) {
      throw new Error(`${what} within 20 seconds.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Starts the server with the picker on, and waits until it listens and its read workers run. */
export async function startNodeServer(options: NodeServerOptions): Promise<NodeServer> {
  const { stack, repoDir, dataDir, readers, from } = options;
  const webUrl = await onFreePort(`http://127.0.0.1:${String(from)}`);
  let log = "";
  const child = fork(MAIN, ["--fixed-port"], {
    execPath: "node",
    execArgv: ["--import", CONTROL],
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      // Only the machine's own settings, so nothing of the developer's reaches the server.
      ...toolEnv("chromium"),
      DIPPER_REPO: repoDir,
      DIPPER_DATA_DIR: dataDir,
      DIPPER_CUBE_URL: stack.cube.apiUrl,
      DIPPER_CUBE_SECRET: stack.cube.secret,
      DIPPER_WEB_URL: webUrl,
      DIPPER_AUTH_SECRET: TEST_SECRET,
      DIPPER_AUTH_DATABASE_URL: stack.databaseUrl,
      DIPPER_GOOGLE_CLIENT_ID: "test",
      DIPPER_GOOGLE_CLIENT_SECRET: "test",
      DIPPER_READ_WORKERS: String(readers),
    },
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", resolve);
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding("utf8").on("data", (text: string) => (log += text));
  }
  try {
    await until(
      () =>
        log.includes('"web_server_started"') &&
        log.split('"read_worker_started"').length - 1 === readers,
      "The web server didn't start",
    );
  } catch (error) {
    child.kill("SIGKILL");
    throw new Error(log, { cause: error });
  }
  return {
    port: Number(new URL(webUrl).port),
    log: () => log,
    endReader: () => {
      child.send("end a reader");
    },
    stop: async () => {
      const start = performance.now();
      child.kill("SIGTERM");
      return { code: await exited, ms: performance.now() - start };
    },
  };
}
