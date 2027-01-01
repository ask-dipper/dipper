// A run that the removed long-running work left stopped can't be tried again.
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { newRun, over } from "../kernel/moves.ts";
import { memoryWork } from "../kernel/store.ts";
import { runCommand } from "../registry.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { testContext } from "../test/context.ts";
import { fakeCube } from "../test/fake-cube.ts";

const MAYA = "maya@acme.com";
const cube = fakeCube();
let repoDir: string;

beforeEach(async () => {
  repoDir = await fixtureRepo();
});

afterEach(async () => {
  await rm(repoDir, { recursive: true, force: true });
});

it("refuses to try old long-running work again, which nothing could do", async () => {
  const work = memoryWork();
  const at = "2026-11-01T10:00:00.000Z";
  const by = { person: MAYA, askedBy: MAYA, via: "person" } as const;
  const stopped = over(
    newRun({ id: "r_old", task: "command:work", input: {}, ...by }, at),
    "stopped",
    at,
  );
  await work.add(stopped, []);
  const maya = testContext({
    person: { email: MAYA, role: "editor", admin: false, support: false, groups: [], scopes: [] },
    cube: cube.cube,
    repoDir,
    work,
    now: () => new Date(at),
  });

  expect(await runCommand("run.retry", { run: "r_old" }, maya)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await work.read("r_old")).toEqual(stopped);
});
