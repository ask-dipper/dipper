// What `pnpm web` and `pnpm web:chat` run, on Acme and on made-up clients in temporary folders.
// Stand-in pnpm and node commands log what `stack/web.sh` runs through `stack/client.sh`, so no
// web server starts.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
  it("defaults to Acme without chat", async () => {
    runWeb([]);
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/ui/src/server/main.ts --dev|client=|repo=${home}/.dipper/acme/repo|data=${home}/.dipper/acme|cube=4000|web=http://127.0.0.1:5173|pi=`,
    ]);
  });

  it("resolves a client slug in DIPPER_CLIENTS_DIR without chat", async () => {
    runWeb(["sample-shop"]);
    expect(await ranLog()).toEqual([
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/ui/src/server/main.ts --dev|client=${sampleShop}|repo=${sampleShop}|data=${home}/.dipper/clients/sample-shop|cube=4004|web=http://127.0.0.1:5173|pi=`,
    ]);
  });

  it("supports --chat and client slug in either order", async () => {
    runWeb(["--chat", "sample-shop"]);
    runWeb(["sample-shop", "--chat"]);
    const expectedServerLine =
      `node args=packages/ui/src/server/main.ts --dev --model openai-codex/gpt-6.2-sol` +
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
      `node args=packages/ui/src/server/main.ts --dev --model openai-codex/gpt-6.2-sol|client=|repo=${home}/.dipper/acme/repo|data=${home}/.dipper/acme|cube=4000|web=http://127.0.0.1:5173|pi=${home}/.pi/agent/auth.json`,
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
      `node args=packages/ui/src/server/main.ts --dev --model anthropic/claude-sonnet-4 --thinking high --fixed-port|client=${sampleShop}|repo=${sampleShop}|data=${home}/.dipper/clients/sample-shop|cube=4004|web=http://127.0.0.1:5180|pi=/custom/auth.json`,
      "pnpm --filter @dipper/ui build:mcp",
      `node args=packages/ui/src/server/main.ts --dev --model=openai-codex/other --thinking=low|client=${sampleShop}|repo=${sampleShop}|data=${home}/.dipper/clients/sample-shop|cube=4004|web=http://127.0.0.1:5173|pi=${home}/.pi/agent/auth.json`,
    ]);
  });

  it("ignores forwarded -- separators from pnpm", async () => {
    runWeb(["--", "--chat", "sample-shop"]);
    runWeb(["--chat", "--", "sample-shop"]);
    const expectedServerLine =
      `node args=packages/ui/src/server/main.ts --dev --model openai-codex/gpt-6.2-sol` +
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
      `node args=packages/ui/src/server/main.ts --dev` +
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
      `node args=packages/ui/src/server/main.ts --dev --fixed-port --model openai-codex/gpt-6.2-sol|client=${beta}|repo=${beta}|data=${home}/.dipper/clients/Beta Dipper|cube=4005|web=http://127.0.0.1:5173|pi=${home}/.pi/agent/auth.json`,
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
