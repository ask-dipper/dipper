// workspace.validate runs dipper validate's checks for whoever builds the workspace.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { clientRepo } from "../test/client-repo.ts";

const fake = salesCube();

it("names each file with a problem, and counts the rest", async () => {
  const repoDir = await clientRepo(false);
  await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  await mkdir(join(repoDir, "hubs"));
  await writeFile(join(repoDir, "hubs/trade.yaml"), "id: trade\n");
  const answer = await runCommand("workspace.validate", {}, fake.as("omar@acme.com", repoDir));
  expect(answer).toMatchObject({
    ok: true,
    result: { ok: false, checked: 2, files: [{ file: "hubs/trade.yaml", warnings: [] }] },
  });
});

it("is for developers", async () => {
  const repoDir = await clientRepo(false);
  const context = fake.as("li@acme.com", repoDir);
  expect(await runCommand("workspace.validate", {}, context)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
});
