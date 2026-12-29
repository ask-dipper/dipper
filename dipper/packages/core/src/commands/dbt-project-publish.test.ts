import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "bun:test";
import type { Context } from "../command.ts";
import type { DbtCheck, DbtChecks } from "../loads/dbt-checks.ts";
import { runCommand } from "../registry.ts";
import { git, headCommit } from "../repo/git.ts";
import { scratchCommit } from "../repo/scratch.ts";
import { commitAll } from "../test/client-repo.ts";
import { setUp } from "../test/sources.ts";

const file = "transform/models/orders.sql";
const check = "checked-run";
const conflict = { ok: false, error: { code: "conflict" } };

async function prepared(path = file) {
  const { repoDir, loads, context } = await setUp();
  if ((await git(repoDir, ["branch", "--show-current"])).trim() !== "main") {
    await git(repoDir, ["branch", "-m", "main"]);
  }
  const before = await headCommit(repoDir);
  const commit = await scratchCommit(repoDir, {
    branch: "dipper/project-check",
    author: context.person.email,
    files: [{ file: path, text: "select 1 as orders\n" }],
    message: "A reviewed project",
  });
  const passed: DbtCheck = {
    run: { id: check, status: "succeeded" },
    version: 0,
    commit,
    failed: 0,
    problems: [],
    nodes: [],
  };
  const latest = vi.fn<DbtChecks["latest"]>().mockResolvedValue(passed);
  const start = vi.fn<DbtChecks["start"]>();
  const developer = { ...context, dbtChecks: { latest, start, rules: { latest, start } } };
  loads.list
    .mockReset()
    .mockResolvedValue([
      { name: "dbt_build", title: "Build models", location: "dbt", schedules: [], settings: [] },
    ]);
  loads.start.mockResolvedValue({ id: "building", status: "queued" });
  const publish = async (as: Context = developer) =>
    runCommand("dbt.project.publish", { commit, check }, as);
  return { repoDir, before, commit, passed, latest, developer, publish, loads };
}

test("Publishing the reviewed project makes exactly the checked commit live once, then builds it.", async () => {
  const { publish, repoDir, commit, latest, developer, loads } = await prepared();
  const list = async () => runCommand("load.list", {}, developer);
  expect(await list()).toMatchObject({
    ok: true,
    result: { loads: [{ projectCommit: commit, projectCheck: check }] },
  });
  expect(await publish()).toMatchObject({
    ok: true,
    result: { commit, build: { id: "building" } },
  });
  expect(latest.mock.calls.at(-1)?.[0]).toBe(`project/${commit}`);
  expect(await headCommit(repoDir)).toBe(commit);
  expect(await readFile(join(repoDir, file), "utf8")).toBe("select 1 as orders\n");
  expect(JSON.stringify(await list())).not.toContain("projectCommit");
  expect(await publish()).toMatchObject(conflict);
  expect(loads.start).toHaveBeenCalledTimes(1);
  expect(loads.start.mock.calls[0]?.[0].load).toBe("dbt_build");
});

test("An older, failed, missing or mismatched project check never authorizes publishing.", async () => {
  const { publish, latest, passed, loads, repoDir, before } = await prepared();
  for (const result of [
    undefined,
    { ...passed, failed: 1 },
    { ...passed, commit: "a".repeat(40) },
    { ...passed, run: { ...passed.run, status: "failed" as const } },
    { ...passed, run: { ...passed.run, id: "later-check" } },
  ]) {
    latest.mockResolvedValueOnce(result);
    expect(await publish()).toMatchObject(conflict);
  }
  expect(await headCommit(repoDir)).toBe(before);
  expect(loads.start).not.toHaveBeenCalled();
});

test("The prepared commit cannot change workspace settings or publish over a later commit.", async () => {
  const outside = await prepared("client.yaml");
  expect(await outside.publish()).toMatchObject(conflict);
  expect(await headCommit(outside.repoDir)).toBe(outside.before);
  const { publish, repoDir, loads } = await prepared();
  await writeFile(join(repoDir, "notes.txt"), "Newer work");
  await commitAll(repoDir, "Work after the review");
  const head = await headCommit(repoDir);
  expect(await publish()).toMatchObject(conflict);
  expect(await headCommit(repoDir)).toBe(head);
  expect(loads.start).not.toHaveBeenCalled();
});

test("A local edit or a moved review branch blocks publication.", async () => {
  const { publish, repoDir, before, loads, developer } = await prepared();
  const folder = join(repoDir, "transform/models");
  await mkdir(folder, { recursive: true });
  await writeFile(join(repoDir, file), "local");
  expect(await publish()).toMatchObject(conflict);
  expect(await readFile(join(repoDir, file), "utf8")).toBe("local");
  await unlink(join(repoDir, file));
  await scratchCommit(repoDir, {
    branch: "dipper/project-check",
    author: developer.person.email,
    files: [{ file, text: "a different project" }],
    message: "Another review",
  });
  expect(await publish()).toMatchObject(conflict);
  expect(await headCommit(repoDir)).toBe(before);
  expect(loads.start).not.toHaveBeenCalled();
});
