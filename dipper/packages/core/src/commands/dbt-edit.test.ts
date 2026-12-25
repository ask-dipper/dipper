import { rm } from "node:fs/promises";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn } from "../test/metric-repo.ts";
import { answer } from "../test/result.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { dbtGet } from "./dbt-edit.ts";

const fake = fakeCube();

it("shows a draft dbt.edit saved as its files and who saved it, and nothing else kept with it", async () => {
  const repoDir = await fixtureRepo();
  try {
    const who = authorIn(fake, "omar@acme.com", repoDir);
    const sql = [{ old: "-- One row per non-test order,", new: "-- One noted row per order," }];
    expect(await runCommand("dbt.edit", { model: "fct_orders", sql }, who)).toMatchObject({
      ok: true,
    });
    const got = answer(dbtGet.output, await runCommand("dbt.get", { name: "fct_orders" }, who));
    expect(got).toMatchObject({ draft: { version: 1, by: "omar@acme.com" } });
    const draft = typeof got === "object" && got !== null && "draft" in got ? got.draft : {};
    expect(Object.keys(draft ?? {}).toSorted()).toEqual([
      "at",
      "by",
      "sql",
      "sqlFile",
      "version",
      "yaml",
      "yamlFile",
    ]);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});
