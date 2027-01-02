import { expect, it } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { contextIn } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { mustBeFreeName } from "./names.ts";

const fake = fakeCube();

it("names a seed's or a snapshot's YAML file that can't be read", async () => {
  for (const folder of ["seeds", "snapshots"]) {
    const repo = await tempFolder();
    await mkdir(join(repo, "transform", folder), { recursive: true });
    await writeFile(
      join(repo, "access.yaml"),
      "people:\n  - email: omar@acme.com\n    role: developer\n    groups: [everyone]\n",
    );
    await writeFile(join(repo, "transform/dbt_project.yml"), "name: acme\n");
    await writeFile(join(repo, "transform", folder, "broken.yml"), `${folder}: [\n`);
    const who = contextIn(repo, "omar@acme.com", fake.cube);
    const error: unknown = await mustBeFreeName(who, "model", "orders").catch(
      (each: unknown) => each,
    );
    const message: unknown = expect.stringContaining(`transform/${folder}/broken.yml isn't YAML`);
    expect(error).toMatchObject({ code: "invalid_file", message });
  }
});
