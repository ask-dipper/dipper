// `dipper validate` as a client repo's pre-commit hook runs it: in its own process, by its exit code.
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "bun:test";
import { startFakeCube } from "@dipper/core";
import { laptop } from "../test/fake-host.ts";

const MAIN = fileURLToPath(new URL("main.ts", import.meta.url));
const BROKEN = "model/cubes/broken.yml";
const APP = `id: sales
title: Sales
access: { visibility: workspace }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: t, type: table, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: totals }
`;

let fake: Awaited<ReturnType<typeof startFakeCube>>;
beforeAll(async () => {
  // As Cube answers every request while one model file isn't valid YAML.
  const message = `Error: Compile errors:\n${BROKEN} Errors:`;
  fake = await startFakeCube({ modelError: () => ({ status: 500, message }) });
});
afterAll(() => {
  fake.close();
});

async function write(repoDir: string, file: string, text: string): Promise<void> {
  await mkdir(dirname(join(repoDir, file)), { recursive: true });
  await writeFile(join(repoDir, file), text);
}

/** A client repo with one app and a broken cube file, and the settings that point at it. */
async function brokenRepo() {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-validate-"));
  await write(repoDir, "access.yaml", "people:\n  - { email: sam@acme.com, role: viewer }\n");
  await write(repoDir, "dipper.config.yaml", "timezone: UTC\n");
  await write(repoDir, "apps/sales/app.yaml", APP);
  await write(repoDir, BROKEN, "cubes: [\n");
  const env = {
    DIPPER_REPO: repoDir,
    DIPPER_CUBE_URL: fake.cube.apiUrl,
    DIPPER_CUBE_SECRET: fake.cube.secret,
  };
  return { repoDir, env };
}

it("passes with a warning that stands out, and says it again in the last line", async () => {
  const { repoDir, env } = await brokenRepo();
  const { run } = await laptop(env);
  const passed = await run(["validate"]);
  expect(passed.code).toBe(0);
  expect(passed.out).toContain(`${BROKEN}\n  - WARNING: Until this file is fixed, Cube can't`);
  expect(passed.out).not.toContain(`ok  ${BROKEN}`);
  expect(passed.out.split("\n").at(-1)).toBe(
    `2 files checked. WARNING: Cube can't answer any query until you fix ${BROKEN}.`,
  );
  await write(repoDir, "terms.yml", "partner: { title: Partner }\n");
  const failed = await run(["validate"]);
  expect(failed.code).toBe(1);
  expect(failed.out.split("\n").at(-1)).toStartWith("1 of 3 files have problems. WARNING: Cube");
});

it("lets an unrelated commit through a pre-commit hook, and stops one with a real problem", async () => {
  const { repoDir, env } = await brokenRepo();
  // Without waiting, so the fake Cube in this process can answer the hook.
  const git = async (...args: string[]) =>
    new Promise<{ failed: boolean; said: string }>((resolve) => {
      const who = ["-c", "user.name=Sam", "-c", "user.email=sam@acme.com"];
      execFile("git", [...who, ...args], { cwd: repoDir }, (error, stdout, stderr) => {
        resolve({ failed: error !== null, said: `${stdout}${stderr}` });
      });
    });
  await git("init", "--quiet");
  const hook = join(repoDir, ".git/hooks/pre-commit");
  await mkdir(dirname(hook), { recursive: true });
  const settings = Object.entries(env).map(([name, value]) => `${name}="${value}"`);
  await writeFile(hook, `#!/bin/sh\n${settings.join(" ")} exec node "${MAIN}" validate\n`);
  await chmod(hook, 0o755);
  await git("add", ".");
  const passed = await git("commit", "--message=Unrelated");
  expect(passed.said).toContain("WARNING: Cube can't answer any query");
  expect(passed.failed).toBe(false);
  await write(repoDir, "terms.yml", "partner: { title: Partner }\n");
  await git("add", ".");
  expect(await git("commit", "--message=Real problem")).toMatchObject({ failed: true });
});
