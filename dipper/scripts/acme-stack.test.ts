// A checkout that sets DIPPER_PORT_OFFSET runs an Acme stack of its own beside the shared one, and
// `pnpm stack:down` deletes only such a stack. They run the real scripts from a copy of the
// checkout, with a home folder of their own and a stand-in for Docker.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { ROOT } from "./checks/files.ts";
import { stackDataDir } from "./thread/read.ts";

const Scripts = Type.Object({ scripts: Type.Record(Type.String(), Type.String()) });

const SETTINGS = [
  "COMPOSE_PROJECT_NAME",
  "DIPPER_DATA_DIR",
  "DIPPER_REPO",
  "DIPPER_STACK_PASSWORD_FILE",
  "DIPPER_AUTH_DATABASE_URL",
  "DIPPER_CUBE_PORT",
  "DIPPER_POSTGRES_PORT",
  "DIPPER_PROXY_PORT",
  "DIPPER_SANDBOX_IMAGE",
];

/** A checkout in a folder of that name, with only the stack scripts and package.json. */
async function checkout(name: string, settings = "") {
  const base = await realpath(await mkdtemp(join(tmpdir(), "dipper-acme-stack-")));
  const root = join(base, name, "dipper");
  const home = join(base, "home");
  const bin = join(base, "bin");
  const log = join(base, "docker.log");
  await mkdir(bin, { recursive: true });
  await mkdir(home);
  await cp(join(ROOT, "stack"), join(root, "stack"), { recursive: true });
  await writeFile(join(root, ".env"), settings, { mode: 0o600 });
  await writeFile(log, "");
  await writeFile(
    join(bin, "docker"),
    `#!/bin/sh\necho "$COMPOSE_PROJECT_NAME: $*" >>'${log}'\nexit "\${DOCKER_STATUS:-0}"\n`,
  );
  await chmod(join(bin, "docker"), 0o755);
  const run = (env: Record<string, string>, ...command: string[]) =>
    spawnSync("bash", [join(root, "stack/client.sh"), ...command], {
      cwd: root,
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ...env },
      encoding: "utf8",
    });
  const read = (env: Record<string, string> = {}) => {
    const lines = run(env, "env").stdout.split("\n");
    return Object.fromEntries(
      SETTINGS.map((key) => [
        key,
        lines.find((line) => line.startsWith(`${key}=`))?.slice(key.length + 1),
      ]),
    );
  };
  return { root, home, bin, run, read, docker: async () => readFile(log, "utf8") };
}

const plain = (home: string) => ({
  COMPOSE_PROJECT_NAME: "dipper",
  DIPPER_DATA_DIR: `${home}/.dipper/acme`,
  DIPPER_REPO: `${home}/.dipper/acme/repo`,
  DIPPER_STACK_PASSWORD_FILE: `${home}/.dipper/postgres/dipper`,
  DIPPER_AUTH_DATABASE_URL: "postgres://dipper@127.0.0.1:5432/dipper",
  DIPPER_CUBE_PORT: "4000",
  DIPPER_POSTGRES_PORT: "5432",
  DIPPER_PROXY_PORT: "4750",
  DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local",
});

describe("Acme's stack", () => {
  it("keeps its name, ports and data when no offset is set", async () => {
    const { home, read } = await checkout("chart-fix");
    expect(read()).toEqual(plain(home));
    expect(read({ DIPPER_PORT_OFFSET: "0" })).toEqual(plain(home));
  });

  it("runs apart from the shared one when the checkout's .env sets an offset", async () => {
    const { home, read } = await checkout("Chart.Fix", "DIPPER_PORT_OFFSET=7\n");
    expect(read()).toEqual({
      COMPOSE_PROJECT_NAME: "dipper_acme-chart-fix",
      DIPPER_DATA_DIR: `${home}/.dipper/acme-chart-fix`,
      DIPPER_REPO: `${home}/.dipper/acme-chart-fix/repo`,
      DIPPER_STACK_PASSWORD_FILE: `${home}/.dipper/postgres/dipper_acme-chart-fix`,
      DIPPER_AUTH_DATABASE_URL: "postgres://dipper@127.0.0.1:5439/dipper",
      DIPPER_CUBE_PORT: "4007",
      DIPPER_POSTGRES_PORT: "5439",
      DIPPER_PROXY_PORT: "4757",
      DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local",
    });
    // The evals always use the shared stack, so `pnpm eval` empties the setting.
    expect(read({ DIPPER_PORT_OFFSET: "" })).toEqual(plain(home));
  });

  it("refuses an offset that is not a number from 1 to 99", async () => {
    const { run } = await checkout("chart-fix");
    const { status, stderr } = run({ DIPPER_PORT_OFFSET: "100" }, "true");
    expect(status).toBe(2);
    expect(stderr).toContain("DIPPER_PORT_OFFSET");
  });

  it.each([
    ["acme", "acme-data.ts", ["--fresh"], ["acme-chart-fix", "--fresh"]],
    ["acme:repo", "acme-repo.ts", [], ["acme-chart-fix/repo"]],
    ["acme:reset", "acme-repo.ts", [], ["--reset", "acme-chart-fix/repo"]],
  ])("is the one pnpm %s works on, even with a client named", async (name, file, extra, args) => {
    const { root, home, bin } = await checkout("chart-fix", "DIPPER_PORT_OFFSET=7\n");
    // Say what the script would be given instead of running it.
    await writeFile(join(bin, "node"), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
    const { scripts } = Value.Parse(
      Scripts,
      JSON.parse(await readFile(join(ROOT, "package.json"), "utf8")),
    );
    const { stdout } = spawnSync("sh", ["-c", [scripts[name], ...extra].join(" ")], {
      cwd: root,
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, DIPPER_CLIENT_DIR: "/clients/juno" },
      encoding: "utf8",
    });
    const paths = args.map((arg) => (arg.startsWith("--") ? arg : `${home}/.dipper/${arg}`));
    expect(stdout.trim().split("\n")).toEqual([`scripts/${file}`, ...paths]);
  });
});

describe("pnpm stack:down", () => {
  async function withData(name: string, settings: string) {
    const made = await checkout(name, settings);
    for (const folder of ["acme", "acme-chart-fix", "clients/juno", "postgres"]) {
      await mkdir(join(made.home, ".dipper", folder), { recursive: true });
    }
    for (const project of ["dipper", "dipper_acme-chart-fix"]) {
      await writeFile(join(made.home, ".dipper/postgres", project), "made-up");
    }
    const has = (path: string) => existsSync(join(made.home, ".dipper", path));
    return { ...made, has };
  }

  it("deletes the checkout's own stack and nothing else", async () => {
    const { run, docker, has } = await withData("chart-fix", "DIPPER_PORT_OFFSET=7\n");
    expect(run({}, "stack/down.sh").status).toBe(0);
    expect(await docker()).toBe(
      "dipper_acme-chart-fix: compose down --volumes --remove-orphans --rmi local\n",
    );
    expect(has("acme-chart-fix")).toBe(false);
    expect(has("postgres/dipper_acme-chart-fix")).toBe(false);
    expect([has("acme"), has("clients/juno"), has("postgres/dipper")]).toEqual([true, true, true]);
  });

  it("keeps the data when Docker can't delete the stack", async () => {
    const { run, has } = await withData("chart-fix", "DIPPER_PORT_OFFSET=7\n");
    expect(run({ DOCKER_STATUS: "1" }, "stack/down.sh").status).toBe(1);
    expect([has("acme-chart-fix"), has("postgres/dipper_acme-chart-fix")]).toEqual([true, true]);
  });

  it("refuses the shared Acme stack and a client's", async () => {
    const { root, run, docker, has } = await withData("chart-fix", "");
    expect(run({}, "stack/down.sh").status).toBe(2);
    const client = join(root, "../acme-chart-fix");
    await mkdir(join(client, "model"), { recursive: true });
    await writeFile(join(client, "cube.js"), "");
    await writeFile(join(client, "client.yaml"), "client: acme\n");
    spawnSync("git", ["init", "--quiet", client]);
    const env = { DIPPER_CLIENT_DIR: client, DIPPER_CUBE_SECRET: "x", DIPPER_PORT_OFFSET: "7" };
    const refused = run(env, "stack/down.sh");
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("only");
    expect(await docker()).toBe("");
    expect(has("acme-chart-fix")).toBe(true);
  });
});

describe("stack/scratch.sh", () => {
  const scratch = async (system: string, tmp: string) => {
    const { root, home } = await checkout("chart-fix");
    const { stdout } = spawnSync(
      "bash",
      ["-c", `uname() { echo ${system}; }; source stack/scratch.sh; printf %s "$TMPDIR"`],
      { cwd: root, env: { PATH: "/usr/bin:/bin", HOME: home, TMPDIR: tmp }, encoding: "utf8" },
    );
    return stdout.replace(home, "~");
  };

  it("moves a Mac's temporary files to a folder Docker can be given", async () => {
    expect(await scratch("Darwin", "/var/folders/ab/cd/T/")).toBe("~/.cache/dipper-scratch");
    expect(await scratch("Darwin", "/tmp")).toBe("~/.cache/dipper-scratch");
  });

  it("keeps a folder someone chose, and Linux's", async () => {
    for (const chosen of ["/Users/sam/scratch", "/var/folders/ab/cd/T/mine"]) {
      expect(await scratch("Darwin", chosen)).toBe(chosen);
    }
    expect(await scratch("Linux", "/tmp")).toBe("/tmp");
  });
});

describe("pnpm thread", () => {
  it("reads a checkout's own Acme stack by its folder's name", () => {
    expect(stackDataDir("acme-chart-fix")).toEndWith("/.dipper/acme-chart-fix");
    expect(stackDataDir("juno")).toEndWith("/.dipper/clients/juno");
  });
});
