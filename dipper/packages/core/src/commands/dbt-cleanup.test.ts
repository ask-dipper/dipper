import { expect, test, vi } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Drops } from "../loads/drop-runner.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, commitAll, contextIn } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

test("A removed model's name keeps its table once a seed or a snapshot has it.", async () => {
  const repoDir = await clientRepo(true);
  const write = async (file: string, text: string): Promise<void> => {
    await mkdir(join(repoDir, file, ".."), { recursive: true });
    await writeFile(join(repoDir, file), text);
  };
  await write("transform/dbt_project.yml", "name: acme\n");
  for (const name of ["regions", "history", "gone"]) {
    await write(`transform/models/${name}.sql`, "select 1 as id\n");
  }
  await commitAll(repoDir, "Add models");
  await rm(join(repoDir, "transform/models"), { recursive: true });
  await write("transform/seeds/regions.csv", "id\n1\n");
  await write("transform/snapshots/history.yml", "snapshots:\n  - name: history\n");
  await commitAll(repoDir, "Make two of them a seed and a snapshot");

  const start = vi.fn<Drops["start"]>(async () =>
    Promise.resolve({ id: "run-1", status: "queued" }),
  );
  const context = {
    ...contextIn(repoDir, "omar@acme.com", fake.cube),
    drops: { start, startEmpty: vi.fn<Drops["startEmpty"]>() },
  };
  for (const model of ["regions", "history"]) {
    const message: unknown = expect.stringContaining(`still has ${model}`);
    expect(await runCommand("dbt.cleanup", { model }, context)).toMatchObject({
      ok: false,
      error: { code: "conflict", message },
    });
  }
  expect(start).not.toHaveBeenCalled();
  expect(await runCommand("dbt.cleanup", { model: "gone" }, context)).toMatchObject({
    result: { model: "gone", drop: { id: "run-1" } },
  });
});
