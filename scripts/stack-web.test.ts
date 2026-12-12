// What `pnpm web` and `pnpm web:chat` run, on Acme and on made-up clients in temporary folders.
// Stand-in pnpm and node commands log what `stack/web.sh` runs through `stack/client.sh`, so no
// web server starts.
import { NODE } from "./test/node.ts";
import { execFileSync, spawn } from "node:child_process";
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { eventually } from "./test/eventually.ts";

const ROOT = resolve(import.meta.dirname, "..");
const WEB = join(ROOT, "stack/web.sh");

let home: string;
let clients: string;
let sampleShop: string;
let beta: string;
let bin: string;

async function stub(path: string, body: string): Promise<void> {
  await writeFile(path, `#!/usr/bin/env bash\n${body}\n`);
  await chmod(path, 0o755);
}

async function createClientRepo(dir: string, offset: number): Promise<void> {
  await mkdir(join(dir, "model"), { recursive: true });
  await writeFile(join(dir, "cube.js"), "module.exports = {};\n");
  await writeFile(join(dir, ".gitignore"), ".env\n");
  await writeFile(
    join(dir, ".env"),
    `CUBEJS_API_SECRET=made-up\nDIPPER_PORT_OFFSET=${String(offset)}\n`,
    { mode: 0o600 },
  );
  execFileSync("git", ["init", "--quiet", dir]);
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "dipper-web-")));
  clients = join(home, "clients");
  sampleShop = join(clients, "sample-shop");
  beta = join(home, "Beta Dipper");
  bin = join(home, "bin");
  await createClientRepo(sampleShop, 4);
  await createClientRepo(beta, 5);
  await mkdir(bin);
  await stub(join(bin, "pnpm"), 'echo "pnpm $*" >>"$HOME/ran.log"');
  await stub(
    join(bin, "node"),
    [
      'printf "node args=%s|client=%s|repo=%s|data=%s|cube=%s|web=%s|pi=%s\\n" \\',
      '  "$*" \\',
      '  "${DIPPER_CLIENT_DIR:-}" \\',
      '  "${DIPPER_REPO:-}" \\',
      '  "${DIPPER_DATA_DIR:-}" \\',
      '  "${DIPPER_CUBE_PORT:-}" \\',
      '  "${DIPPER_WEB_URL:-}" \\',
      '  "${DIPPER_PI_AUTH_FILE:-}" >>"$HOME/ran.log"',
      // A server that keeps running, as a real one does, while the file hold is there.
      "if [[ -f $HOME/hold ]]; then sleep 30; fi",
    ].join("\n"),
  );
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

function runWeb(args: readonly string[], env: Record<string, string> = {}, cwd = ROOT): string {
  return execFileSync(WEB, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: home,
      DIPPER_ENV_FILE: join(home, "repo.env"),
      DIPPER_CLIENTS_DIR: clients,
      ...env,
    },
  });
}

/** The settings runWeb gives stack/web.sh. */
const webEnv = (env: Readonly<Record<string, string>> = {}): Record<string, string> => ({
  PATH: `${bin}:/usr/bin:/bin`,
  HOME: home,
  DIPPER_ENV_FILE: join(home, "repo.env"),
  DIPPER_CLIENTS_DIR: clients,
  ...env,
});

/** Starts a web server that keeps running, and waits until it serves. */
async function keepServing(args: readonly string[]): Promise<ReturnType<typeof spawn>> {
  await writeFile(join(home, "hold"), "");
  const server = spawn(WEB, args, { cwd: ROOT, env: webEnv(), stdio: "ignore" });
  await eventually(async () => {
    expect(await ranLog()).toContainEqual<unknown>(expect.stringMatching(/^node /u));
  });
  await rm(join(home, "hold"));
  return server;
}

async function stop(server: ReturnType<typeof spawn>): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) {
    return;
  }
  const exited = new Promise((done) => server.once("exit", done));
  server.kill("SIGKILL");
  await exited;
}

function failure(args: readonly string[], env: Record<string, string> = {}): string {
  try {
    runWeb(args, env);
  } catch (error) {
    if (error instanceof Error && "stderr" in error) {
      return String(error.stderr);
    }
    throw error;
  }
  throw new Error("stack/web.sh ran");
}

const ranLog = async (): Promise<string[]> => {
  const text = await readFile(join(home, "ran.log"), "utf8").catch(() => "");
  return text.trim().split("\n").filter(Boolean);
};

describe("stack/web.sh", () => {
  async function releaseCheckout() {
    const checkout = join(home, "release");
    await cp(join(ROOT, "stack"), join(checkout, "stack"), { recursive: true });
    const dist = join(checkout, "packages/ui/dist");
    await mkdir(join(dist, "assets"), { recursive: true });
    await writeFile(join(dist, "index.html"), '<script src="/assets/app.js"></script>');
    await mkdir(join(dist, ".vite"));
    await writeFile(
      join(dist, ".vite/manifest.json"),
      JSON.stringify({ "index.html": { file: "assets/app.js", isEntry: true } }),
    );
    await writeFile(join(dist, "assets/app.js"), "app");
    await writeFile(join(dist, "view.html"), "MCP");
    return join(checkout, "stack/web.sh");
  }

  it("starts built mode without compiling or enabling Vite", async () => {
    execFileSync(await releaseCheckout(), ["--built"], { env: webEnv() });
    expect(await ranLog()).toEqual<unknown>([
      expect.stringMatching(/^node args=packages\/server\/src\/main\.ts\|/u),
    ]);
  });

  it("starts a release with the client's model and never the developer's Pi credentials", async () => {
    const web = await releaseCheckout();
    const env = webEnv({ DIPPER_PI_AUTH_FILE: "/home/example/personal.json" });
    execFileSync(web, ["--built", "--chat", "sample-shop"], { env });
    execFileSync(web, ["--built", "--chat", "--model", "provider/selected"], { env });
    const lines = await ranLog();
    expect(lines[0]).toStartWith("node args=packages/server/src/main.ts|client=");
    expect(lines[1]).toStartWith(
      "node args=packages/server/src/main.ts --model provider/selected|client=",
    );
    for (const line of lines) {
      expect(line).toEndWith("|pi=");
    }
  });

  it("drops the personal model even when the public address comes from client settings", async () => {
    await writeFile(
      join(sampleShop, ".env"),
      "CUBEJS_API_SECRET=made-up\nDIPPER_PORT_OFFSET=4\nDIPPER_PUBLIC_URL=https://example.test\nDIPPER_PI_AUTH_FILE=/private/example\n",
    );
    runWeb(["--chat", "sample-shop"]);
    const lines = await ranLog();
    expect(lines[1]).toStartWith("node args=packages/server/src/main.ts --dev|client=");
    expect(lines[1]).toEndWith("|pi=");
  });

  it("defaults to Acme without chat", async () => {
    runWeb([]);
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/server/src/main.ts --dev|client=|repo=${home}/.dipper/acme/repo|data=${home}/.dipper/acme|cube=4000|web=http://127.0.0.1:5173|pi=`,
    ]);
  });

  it("resolves a client slug in DIPPER_CLIENTS_DIR without chat", async () => {
    runWeb(["sample-shop"]);
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/server/src/main.ts --dev|client=${sampleShop}|repo=${sampleShop}|data=${home}/.dipper/clients/sample-shop|cube=4004|web=http://127.0.0.1:5173|pi=`,
    ]);
  });

  it("supports --chat and client slug in either order", async () => {
    runWeb(["--chat", "sample-shop"]);
    runWeb(["sample-shop", "--chat"]);
    const expectedServerLine =
      `node args=packages/server/src/main.ts --dev --model openai-codex/gpt-6.2-sol` +
      `|client=${sampleShop}|repo=${sampleShop}|data=${home}/.dipper/clients/sample-shop|cube=4004|web=http://127.0.0.1:5173|pi=${home}/.pi/agent/auth.json`;
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      expectedServerLine,
      "pnpm --filter @dipper/ui build:mcp",
      expectedServerLine,
    ]);
  });

  it("supports --chat without a client (Acme)", async () => {
    runWeb(["--chat"]);
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/server/src/main.ts --dev --model openai-codex/gpt-6.2-sol|client=|repo=${home}/.dipper/acme/repo|data=${home}/.dipper/acme|cube=4000|web=http://127.0.0.1:5173|pi=${home}/.pi/agent/auth.json`,
    ]);
  });

  it("forwards explicit --model, --thinking, --fixed-port, and preserves env overrides", async () => {
    runWeb(
      [
        "--chat",
        "sample-shop",
        "--model",
        "anthropic/claude-sonnet-4",
        "--thinking",
        "high",
        "--fixed-port",
      ],
      {
        DIPPER_PI_AUTH_FILE: "/custom/auth.json",
        DIPPER_WEB_URL: "http://127.0.0.1:5180",
      },
    );
    runWeb(["--chat", "sample-shop", "--model=openai-codex/other", "--thinking=low"]);
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/server/src/main.ts --dev --model anthropic/claude-sonnet-4 --thinking high --fixed-port|client=${sampleShop}|repo=${sampleShop}|data=${home}/.dipper/clients/sample-shop|cube=4004|web=http://127.0.0.1:5180|pi=/custom/auth.json`,
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/server/src/main.ts --dev --model=openai-codex/other --thinking=low|client=${sampleShop}|repo=${sampleShop}|data=${home}/.dipper/clients/sample-shop|cube=4004|web=http://127.0.0.1:5173|pi=${home}/.pi/agent/auth.json`,
    ]);
  });

  it("ignores forwarded -- separators from pnpm", async () => {
    runWeb(["--", "--chat", "sample-shop"]);
    runWeb(["--chat", "--", "sample-shop"]);
    const expectedServerLine =
      `node args=packages/server/src/main.ts --dev --model openai-codex/gpt-6.2-sol` +
      `|client=${sampleShop}|repo=${sampleShop}|data=${home}/.dipper/clients/sample-shop|cube=4004|web=http://127.0.0.1:5173|pi=${home}/.pi/agent/auth.json`;
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      expectedServerLine,
      "pnpm --filter @dipper/ui build:mcp",
      expectedServerLine,
    ]);
  });

  it("resolves direct absolute and relative folder paths", async () => {
    runWeb([beta]);
    runWeb(["./Beta Dipper"], {}, home);
    const expectedServerLine =
      `node args=packages/server/src/main.ts --dev` +
      `|client=${beta}|repo=${beta}|data=${home}/.dipper/clients/Beta Dipper|cube=4005|web=http://127.0.0.1:5173|pi=`;
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      expectedServerLine,
      "pnpm --filter @dipper/ui build:mcp",
      expectedServerLine,
    ]);
  });

  it("preserves DIPPER_CLIENT_DIR when no positional client is given", async () => {
    runWeb(["--chat", "--fixed-port"], { DIPPER_CLIENT_DIR: beta });
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/server/src/main.ts --dev --fixed-port --model openai-codex/gpt-6.2-sol|client=${beta}|repo=${beta}|data=${home}/.dipper/clients/Beta Dipper|cube=4005|web=http://127.0.0.1:5173|pi=${home}/.pi/agent/auth.json`,
    ]);
  });

  it("refuses unknown slugs, extra arguments, unknown options, and missing option values before building", async () => {
    expect(failure(["no-such-client"])).toMatch(/clients\/no-such-client/);
    expect(failure(["sample-shop", "extra"])).toMatch(/Usage:/);
    expect(failure(["--bogus"])).toMatch(/Unknown option/);
    expect(failure(["--model"])).toMatch(/needs a value/);
    expect(failure(["--model", "--chat"])).toMatch(/needs a value/);
    expect(failure(["--model="])).toMatch(/needs a value/);
    expect(failure(["--thinking"])).toMatch(/needs a value/);
    expect(failure(["--thinking="])).toMatch(/needs a value/);
    expect(await ranLog()).toEqual([]);
  });

  it("refuses a client pinned to another machine before building", async () => {
    await writeFile(join(sampleShop, "dipper.env"), "DIPPER_HOST=elsewhere\n");
    expect(failure(["sample-shop"])).toMatch(/sample-shop runs on elsewhere/);
    expect(failure([], { DIPPER_CLIENT_DIR: sampleShop })).toMatch(/runs on elsewhere/);
    expect(await ranLog()).toEqual([]);
  });

  it("keeps its lock private on first start and when taking over a stale lock", async () => {
    const lock = join(home, ".dipper/clients/sample-shop/web.lock");
    runWeb(["sample-shop"]);
    expect((await stat(lock)).mode & 0o777).toBe(0o600);
    await chmod(lock, 0o644);
    runWeb(["sample-shop"]);
    expect((await stat(lock)).mode & 0o777).toBe(0o600);
  });

  it("refuses a linked web lock without reading or overwriting its target", async () => {
    const data = join(home, ".dipper/clients/sample-shop");
    await mkdir(data, { recursive: true });
    const target = join(home, "other-file");
    await writeFile(target, "untouched");
    await symlink(target, join(data, "web.lock"));
    expect(failure(["sample-shop"])).toContain("web.lock");
    expect(await readFile(target, "utf8")).toBe("untouched");
  });

  it("refuses a second web server for the same client, naming the one that runs", async () => {
    const first = await keepServing(["sample-shop"]);
    try {
      const problem = failure(["sample-shop", "--chat"]);
      expect(problem).toContain(
        `sample-shop's web server already runs, as process ${String(first.pid)}`,
      );
      expect(problem).toContain("http://127.0.0.1:5173");
      // Another client's server runs beside it.
      runWeb([beta]);
    } finally {
      await stop(first);
    }
    // Once it stops, the next one starts.
    runWeb(["sample-shop"]);
    expect((await ranLog()).filter((line) => line.includes(`client=${sampleShop}|`))).toHaveLength(
      2,
    );
  });

  it("refuses a second web server while one from a release before packages/server runs", async () => {
    // Its command line names the server's old folder, which is how the lock knows it.
    const old = spawn(
      NODE,
      ["-e", "setInterval(() => {}, 1000)", "packages/ui/src/server/main.ts"],
      { stdio: "ignore" },
    );
    try {
      const pid = String(old.pid);
      // The launcher's own settings, so the time is written in its time zone.
      const started = execFileSync("ps", ["-p", pid, "-o", "lstart="], {
        encoding: "utf8",
        env: webEnv(),
      }).replace(/\n$/u, "");
      await mkdir(join(home, ".dipper/clients/sample-shop"), { recursive: true });
      await writeFile(
        join(home, ".dipper/clients/sample-shop/web.lock"),
        `pid=${pid}\nstarted=${started}\nurl=\n`,
      );
      expect(failure(["sample-shop"])).toContain(
        `sample-shop's web server already runs, as process ${pid}`,
      );
    } finally {
      await stop(old);
    }
  });

  it("takes a lock whose process number another web server reused, as after a reboot", async () => {
    const other = await keepServing([beta]);
    try {
      await mkdir(join(home, ".dipper/clients/sample-shop"), { recursive: true });
      await writeFile(
        join(home, ".dipper/clients/sample-shop/web.lock"),
        `pid=${String(other.pid)}\nstarted=Thu Jan  1 00:00:00 2026\nurl=\n`,
      );
      runWeb(["sample-shop"]);
    } finally {
      await stop(other);
    }
    expect(await ranLog()).toContainEqual<unknown>(
      expect.stringContaining(`client=${sampleShop}|`),
    );
  });

  it("waits as long as DIPPER_STACK_WAIT_SECONDS says for the client's Postgres", async () => {
    // Offset 97: Postgres on 5529, where nothing listens yet.
    const gamma = join(clients, "gamma");
    await createClientRepo(gamma, 97);
    const start = Date.now();
    expect(failure(["gamma"], { DIPPER_STACK_WAIT_SECONDS: "2" })).toMatch(
      /gamma's stack isn't answering: Postgres on 127\.0\.0\.1:5529.*pnpm client:restart/su,
    );
    expect(Date.now() - start).toBeGreaterThanOrEqual(1500);
    expect(await ranLog()).not.toContainEqual(expect.stringMatching(/^node /u));
    // Once Postgres answers, the server starts.
    const postgres = createServer((socket) => socket.end());
    await new Promise<void>((done) => postgres.listen(5529, "127.0.0.1", done));
    try {
      runWeb(["gamma"], { DIPPER_STACK_WAIT_SECONDS: "2" });
    } finally {
      postgres.close();
    }
    expect(await ranLog()).toContainEqual<unknown>(expect.stringContaining(`client=${gamma}|`));
  });

  it("starts one of two servers started at once for a client whose lock is stale", async () => {
    await mkdir(join(home, ".dipper/clients/sample-shop"), { recursive: true });
    await writeFile(join(home, ".dipper/clients/sample-shop/web.lock"), "pid=999999\nurl=\n");
    // A slow look at the old process, so both launchers find the stale lock before either takes it.
    await stub(join(bin, "ps"), 'sleep 0.5; exec /bin/ps "$@"');
    await writeFile(join(home, "hold"), "");
    const servers = [0, 1].map(() =>
      spawn(WEB, ["sample-shop"], {
        cwd: ROOT,
        env: webEnv(),
        stdio: ["ignore", "ignore", "pipe"],
      }),
    );
    const said = servers.map((server) => {
      let text = "";
      server.stderr.on("data", (chunk) => (text += String(chunk)));
      return () => text;
    });
    try {
      await eventually(
        async () => {
          expect(await ranLog()).toContainEqual<unknown>(expect.stringMatching(/^node /u));
          expect(said.map((text) => text()).join("")).toMatch(/already runs|is starting/u);
        },
        { timeout: 5000 },
      );
      expect((await ranLog()).filter((line) => line.startsWith("node "))).toHaveLength(1);
    } finally {
      await Promise.all(servers.map(stop));
      await rm(join(home, "hold"), { force: true });
    }
  }, 15_000);

  it("refuses a second server while the first waits for the client's Postgres", async () => {
    const gamma = join(clients, "gamma");
    await createClientRepo(gamma, 96);
    const first = spawn(WEB, ["gamma"], {
      cwd: ROOT,
      env: webEnv({ DIPPER_STACK_WAIT_SECONDS: "5" }),
      stdio: "ignore",
    });
    try {
      await eventually(async () => {
        expect(await readFile(join(home, ".dipper/clients/gamma/web.lock"), "utf8")).toContain(
          `pid=`,
        );
      });
      expect(failure(["gamma"])).toMatch(/gamma's web server already runs, as process \d+/u);
    } finally {
      await stop(first);
    }
  });

  it("lets Acme run a web server from each worktree", async () => {
    const first = await keepServing([]);
    try {
      runWeb([]);
      expect(await ranLog()).toHaveLength(4);
    } finally {
      await stop(first);
    }
  });

  it("prints Usage on --help and -h without running build or server", async () => {
    expect(runWeb(["--help"])).toMatch(/Usage:/);
    expect(runWeb(["-h"])).toMatch(/Usage:/);
    expect(await ranLog()).toEqual([]);
  });
});

describe("package.json web scripts", () => {
  it("wires web and web:chat through stack/web.sh", async () => {
    const manifest: unknown = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8"));
    expect(manifest).toMatchObject({
      scripts: {
        web: "stack/web.sh",
        "web:chat": "stack/web.sh --chat",
      },
    });
  });
});
