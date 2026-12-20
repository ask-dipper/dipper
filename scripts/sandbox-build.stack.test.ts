// Ask Docker what can enter the sandbox build, using only a temporary fixture.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { it, expect } from "bun:test";

const dockerfile = "stack/sandbox/Dockerfile";
const allowed = [
  ".python-version",
  "pyproject.toml",
  "uv.lock",
  "packages/data-core/pyproject.toml",
  "packages/data-core/native/lib.rs",
  "packages/data-core/native/rank.rs",
  "packages/data-core/native/slope.rs",
  "packages/data-core/src/dipper_data_core/py.typed",
  "packages/data-core/src/dipper_data_core/__init__.py",
  "packages/data-core/src/dipper_data_core/sandbox/bridge.py",
];
const excluded = [
  ".env",
  ".git/config",
  ".worktrees/client/.env",
  "packages/data-core/.env.dev",
  "packages/data-core/native/other.rs",
  "packages/data-core/tests/test_private.py",
  "packages/data-core/src/dipper_data_core/.env",
  "packages/data-core/src/dipper_data_core/.venv/private.py",
  "packages/data-core/src/dipper_data_core/run.duckdb",
  "packages/data-core/src/dipper_data_core/sandbox/key.pem",
  "packages/data-core/src/dipper_data_core/sandbox/account.json",
  "packages/data-core/src/dipper_data_core/__pycache__/bridge.pyc",
];

it("limits the sandbox build context to runtime code and dependency inputs", async () => {
  const work = await mkdtemp(join(tmpdir(), "sandbox-build-"));
  try {
    const context = join(work, "context");
    const output = join(work, "output");
    for (const name of [...allowed, ...excluded]) {
      const file = join(context, name);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, "fixture");
    }
    await mkdir(dirname(join(context, dockerfile)), { recursive: true });
    await writeFile(join(context, dockerfile), "FROM scratch\nCOPY . /\n");
    for (const name of [".dockerignore", `${dockerfile}.dockerignore`]) {
      const rules = resolve(import.meta.dirname, "..", name);
      if (existsSync(rules)) {
        await copyFile(rules, join(context, name));
      }
    }
    execFileSync(
      "docker",
      [
        "build",
        "--network=none",
        "--file",
        dockerfile,
        "--output",
        `type=local,dest=${output}`,
        ".",
      ],
      { cwd: context, stdio: "pipe" },
    );
    expect([...allowed, ...excluded].filter((name) => existsSync(join(output, name)))).toEqual(
      allowed,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
