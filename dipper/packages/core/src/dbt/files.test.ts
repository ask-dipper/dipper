import { expect, it } from "bun:test";
import { parse, parseDocument } from "yaml";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { DbtDraft } from "./draft.ts";
import { draftFiles, withEntry } from "./files.ts";

it("keeps a count's weighting and a local clock's zone in the model YAML", async () => {
  const repo = await tempFolder();
  await mkdir(join(repo, "transform/models"), { recursive: true });
  await writeFile(join(repo, "transform/dbt_project.yml"), "name: visits\n");
  const weighting = "Share of each sale credited to the visit";
  const temporal = { kind: "local_datetime", timezone: "Europe/Paris" };
  const input = {
    model: "fct_visits",
    description: "One visit",
    sql: "select sale_count, opened_at from {{ ref('stg_shop__visits') }}",
    columns: [
      {
        name: "sale_count",
        type: "decimal(16,4)",
        description: "Sales credited",
        pii: false,
        weighting,
      },
      { name: "opened_at", type: "timestamp", description: "Shop time", pii: false, temporal },
    ],
  };
  const draft = Value.Parse(DbtDraft, input);
  const { files } = await draftFiles(repo, draft);
  const yaml = files.find(({ file }) => file.endsWith("fct_visits.yml"));
  expect(parse(yaml?.text ?? "")).toMatchObject({
    models: [
      { columns: [{ config: { meta: { weighting } } }, { config: { meta: { temporal } } }] },
    ],
  });
});

it("adds an entry whose own YAML uses an anchor", () => {
  const entry = parseDocument("name: lines\nmeta: { key: &key [a, b] }\ntested: *key\n");
  const text = withEntry("models.yml", "models: []\n", {
    list: "models",
    name: "lines",
    node: () => entry.contents,
  });
  expect(parse(text)).toEqual({
    models: [{ name: "lines", meta: { key: ["a", "b"] }, tested: ["a", "b"] }],
  });
});
