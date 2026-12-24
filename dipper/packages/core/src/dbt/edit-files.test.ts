import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { parse } from "yaml";
import { hashOf } from "../drafts/text-edit.ts";
import { editDraftFiles } from "./edit-files.ts";

test("An edit of a file's last model keeps the entry a lower draft added after it.", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-edit-"));
  const folder = "transform/models/marts";
  const [sqlFile, yamlFile] = [`${folder}/fct_a.sql`, `${folder}/m.yml`];
  const sql = "select 1 as id\n";
  // No line break ends the file.
  const published = "models:\n  - name: fct_a\n    description: A";
  await mkdir(join(repoDir, folder), { recursive: true });
  await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\n");
  await writeFile(join(repoDir, sqlFile), sql);
  await writeFile(join(repoDir, yamlFile), published);
  const { files } = await editDraftFiles(
    repoDir,
    {
      edit: true,
      model: "fct_a",
      description: "A better",
      sqlFile,
      sql,
      sqlBase: hashOf(sql),
      yamlFile,
      yaml: `${published} better`,
      yamlBase: hashOf(published),
    },
    new Map([[yamlFile, `${published}\n  - name: fct_b\n    description: B\n`]]),
  );
  const text: unknown = parse(files.find(({ file }) => file === yamlFile)?.text ?? "");
  expect(text).toEqual({
    models: [
      { name: "fct_a", description: "A better" },
      { name: "fct_b", description: "B" },
    ],
  });
});
