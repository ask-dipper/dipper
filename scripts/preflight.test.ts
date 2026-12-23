// What a machine is told before an install, a demo or a client's restart changes anything. Each
// test gives the script a PATH of its own, with stand-ins for the tools that machine has.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { beforeEach, describe, expect, it, onTestFinished } from "bun:test";

const ALL = ["git", "pnpm", "uv", "jq", "lsof", "curl", "python3", "flock"];

let home: string;
let bin: string;
/** Ports nothing listens on, so another stack on this machine doesn't matter. */
const FREE = { DIPPER_CUBE_PORT: "1", DIPPER_POSTGRES_PORT: "2", DIPPER_PROXY_PORT: "3" };

async function tool(name: string, body = ""): Promise<void> {
  await writeFile(join(bin, name), `#!/bin/bash\n${body}\n`);
  await chmod(join(bin, name), 0o755);
}

/** Puts this machine's own tools on the PATH. */
async function link(...names: string[]): Promise<void> {
  for (const name of names) {
    const { stdout } = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" });
    await symlink(stdout.trim(), join(bin, name));
  }
}

/** Every disk has this much free, except the one that holds `path`, which is full. */
const df = async (gigabytes: number, path = "none") =>
  tool(
    "df",
    `free=${String(gigabytes * 1024 * 1024)}
[[ $2 != "${path}" ]] || free=0
echo "Filesystem"
echo "disk 1 1 $free 1% /"`,
  );

/** Every tool, with Docker running and room on the disk. */
async function goodMachine(): Promise<void> {
  await Promise.all(ALL.map(async (name) => tool(name)));
  await tool("node", "echo 24.11.0");
  await tool("docker");
  await df(100);
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "dipper-preflight-"));
  onTestFinished(async () => rm(home, { recursive: true, force: true }));
  bin = join(home, "bin");
  await mkdir(bin);
  await link("dirname", "sed", "awk");
  await df(100);
});

async function script(args: readonly string[], env: Record<string, string>) {
  // Not spawnSync, which would keep this process from answering on a port.
  const child = spawn("/bin/bash", args, {
    env: { PATH: bin, HOME: home, ...env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const [said] = await Promise.all([text(child.stderr), once(child, "close")]);
  return { status: child.exitCode, said };
}

const preflight = async (mode: string, env: Record<string, string> = {}) =>
  script([resolve(import.meta.dirname, "preflight.sh"), mode], { ...FREE, ...env });

/** A port another program listens on until the test ends. */
async function busyPort(): Promise<string> {
  const server = createServer((socket) => {
    socket.destroy();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
  });
  const address = server.address();
  return typeof address === "object" && address !== null ? String(address.port) : "";
}

describe("scripts/preflight.sh", () => {
  it("lists every missing tool at once", async () => {
    const { status, said } = await preflight("client");
    expect(status).toBe(1);
    const tools = ["Node", "Git", "pnpm", "uv", "Docker", "jq", "lsof", "curl", "python3", "flock"];
    for (const name of tools) {
      expect(said).toMatch(new RegExp(`^  - ${name} .*isn't installed\\. \\S`, "mu"));
    }
    expect(said).toEndWith("Then run pnpm client:restart again.\n");
  });

  it.each(["install", "demo", "client"])("says nothing on a machine ready to %s", async (mode) => {
    await goodMachine();
    expect(await preflight(mode)).toEqual({ status: 0, said: "" });
  });

  it("asks an install for neither Docker nor a client's tools", async () => {
    const { said } = await preflight("install");
    expect(said).toContain("uv isn't installed");
    expect(said).not.toMatch(/Docker|jq|lsof/u);
  });

  it("lets a CI job install without uv", async () => {
    await goodMachine();
    await rm(join(bin, "uv"));
    expect((await preflight("install")).status).toBe(1);
    expect((await preflight("install", { CI: "true" })).status).toBe(0);
    expect((await preflight("demo", { CI: "true" })).status).toBe(1);
  });

  it("wants the Node version package.json names", async () => {
    await goodMachine();
    for (const [version, status] of [
      ["22.20.0", 1],
      ["24.10.9", 1],
      ["24.12.0", 0],
      ["25.0.0", 0],
    ] as const) {
      await tool("node", `echo ${version}`);
      expect((await preflight("demo")).status).toBe(status);
    }
    await tool("node", "echo 24.10.9");
    expect((await preflight("demo")).said).toContain(
      "24.11 or later is needed, and this is 24.10.9",
    );
  });

  it("tells a stopped Docker from one this account can't use, and wants Compose", async () => {
    await goodMachine();
    await tool("docker", "echo 'Cannot connect to the Docker daemon' >&2; exit 1");
    const { said } = await preflight("demo");
    expect(said).toContain("Docker isn't running.");
    expect(said).toContain("Docker Compose v2 isn't installed.");
    await tool("docker", "[[ $1 != version ]] || { echo 'permission denied' >&2; exit 1; }");
    expect((await preflight("demo")).said).toContain("Your account can't use Docker.");
  });

  it("names whatever holds a port, unless it is this stack's own container", async () => {
    await goodMachine();
    const port = await busyPort();
    const env = { DIPPER_CUBE_PORT: port, COMPOSE_PROJECT_NAME: "dipper-shop" };
    expect((await preflight("client", env)).said).toContain(
      `Port ${port}, for Cube, is taken by another program.`,
    );
    await tool("docker", '[[ "$*" != "ps --filter publish="* ]] || echo shop-db');
    expect((await preflight("client", env)).said).toContain("the Docker container shop-db.");
    await tool("docker", '[[ "$*" != *compose.project=dipper-shop ]] || echo 1a2b3c');
    expect(await preflight("client", env)).toEqual({ status: 0, said: "" });
  });

  it("never holds up an install for disk space, since a new checkout shares most files", async () => {
    await goodMachine();
    await df(0);
    const checkout = join(home, "checkout");
    await mkdir(join(checkout, "scripts"), { recursive: true });
    for (const file of ["package.json", "scripts/preflight.sh"]) {
      await copyFile(resolve(import.meta.dirname, "..", file), join(checkout, file));
    }
    const fresh = await script([join(checkout, "scripts/preflight.sh"), "install"], {});
    expect(fresh).toEqual({ status: 0, said: "" });
    expect((await preflight("client")).said).toContain("2 GB of free disk space is needed");
  });

  it("warns about room for the demo's images where Docker keeps them, until they are there", async () => {
    await goodMachine();
    const docker = async (folder: string, images: number) =>
      tool("docker", `case $1 in info) echo ${folder} ;; image) exit ${String(images)} ;; esac`);
    const disk = join(home, "docker");
    await mkdir(disk);

    await docker(disk, 1);
    await df(100, disk);
    const { status, said } = await preflight("demo");
    expect(status).toBe(0);
    expect(said).toMatch(/^Warning: [^\n]*8 GB[^\n]*\n$/u);
    expect(said).toContain(`${disk} has 0 GB`);
    await df(100, home);
    expect(await preflight("demo")).toEqual({ status: 0, said: "" });
    // On a Mac, Docker names a folder inside its virtual machine, whose disk is a file at home.
    await docker(join(home, "only-in-the-machine"), 1);
    expect((await preflight("demo")).said).toContain(`${home} has 0 GB`);
    await docker(disk, 0);
    await df(0);
    expect(await preflight("demo")).toEqual({ status: 0, said: "" });
  });
});

describe("scripts/demo.sh", () => {
  it("checks Acme's own project and ports, whatever the shell exports for another", async () => {
    await goodMachine();
    // stack/client.sh needs these, and without uv the demo goes no further than the check.
    await link("bash", "mkdir", "find", "wc", "tr", "basename");
    await rm(join(bin, "uv"));
    const port = await busyPort();
    const asked = join(home, "asked");
    await tool("docker", `echo "$*" >>"${asked}"`);
    const { status, said } = await script([resolve(import.meta.dirname, "demo.sh")], {
      COMPOSE_PROJECT_NAME: "myproj",
      DIPPER_CUBE_PORT: port,
      DIPPER_CLIENT_DIR: join(home, "another-client"),
    });
    expect(status).toBe(1);
    expect(said).toContain("uv isn't installed");
    expect(said).not.toContain(`Port ${port},`);
    expect(await readFile(asked, "utf8")).not.toContain("myproj");
  });
});

describe("scripts/setup-duckdb.sh", () => {
  // uv, with a Python that can't reach extensions.duckdb.org.
  const offline = `[[ "$*" != *install_extension* ]] || { echo Traceback >&2; echo IOError >&2; exit 1; }`;
  const setup = (...args: string[]) =>
    spawnSync("/bin/bash", [resolve(import.meta.dirname, "setup-duckdb.sh"), ...args], {
      env: { PATH: bin, HOME: home },
      encoding: "utf8",
    });

  it("warns in one line during an install, and fails on its own", async () => {
    await tool("uv", offline);
    const { status, stderr } = setup("--optional");
    expect(status).toBe(0);
    expect(stderr).toMatch(/^Warning: [^\n]*pnpm setup:duckdb[^\n]*\n$/u);
    expect(setup().status).toBe(1);
    expect(setup().stderr).toContain("IOError");
  });

  it("still fails an install whose Python environment can't be made", async () => {
    await tool("uv", "echo 'error: The lockfile needs to be updated' >&2; exit 2");
    const { status, stderr } = setup("--optional");
    expect(status).toBe(2);
    expect(stderr).toBe("error: The lockfile needs to be updated\n");
  });

  it("leaves Python out of an install without uv, which only a CI job gets this far with", () => {
    const { status, stderr } = setup("--optional");
    expect(status).toBe(0);
    expect(stderr).toMatch(/^Warning: uv isn't installed[^\n]*pnpm setup:duckdb[^\n]*\n$/u);
  });

  it("says nothing once the extensions are there", async () => {
    await tool("uv");
    for (const { status, stderr } of [setup("--optional"), setup()]) {
      expect(status).toBe(0);
      expect(stderr).toBe("");
    }
  });
});
