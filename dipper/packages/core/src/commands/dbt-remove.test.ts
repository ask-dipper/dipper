import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn } from "../test/metric-repo.ts";
import { clientRepo, commitAll } from "./client-repo.ts";

const fake = fakeCube();

it("refuses to remove a model whose only reader names it after a comment that holds dashes", async () => {
  const repoDir = await clientRepo(true);
  const folder = join(repoDir, "transform/models/marts");
  await mkdir(folder, { recursive: true });
  await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\nprofile: dipper\n");
  await writeFile(join(folder, "fct_spare.sql"), "select 1 as id\n");
  await writeFile(
    join(folder, "fct_reader.sql"),
    "select id {# was -- net #} from {{ ref('fct_spare') }}\n",
  );
  await commitAll(repoDir, "Add models");
  const removed = await runCommand(
    "dbt.remove",
    { model: "fct_spare" },
    authorIn(fake, "omar@acme.com", repoDir),
  );
  const naming: unknown = expect.stringContaining("the models fct_reader");
  expect(removed).toMatchObject({ ok: false, error: { message: naming } });
});
