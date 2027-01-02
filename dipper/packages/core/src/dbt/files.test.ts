import { expect, it } from "bun:test";
import { parse } from "yaml";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { DbtDraft } from "./draft.ts";
import { editableDraftFiles } from "./edit-files.ts";
import { draftFiles } from "./files.ts";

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

it("adds a new model's entry to a YAML file that already has the model's name", async () => {
  const repo = await tempFolder();
  const file = "transform/models/marts/shop.yml";
  await mkdir(join(repo, "transform/models/marts"), { recursive: true });
  await writeFile(join(repo, "transform/dbt_project.yml"), "name: visits\n");
  await writeFile(join(repo, file), "sources:\n  - name: shop\n    tables: [{ name: orders }]\n");
  const definition = Value.Parse(DbtDraft, {
    model: "shop",
    description: "One order",
    sql: "select id from {{ source('shop', 'orders') }}",
    columns: [{ name: "id", type: "bigint", description: "The order", pii: false }],
  });
  const { files } = await draftFiles(repo, definition);
  const yaml = files.find((each) => each.file === file)?.text ?? "";
  expect(parse(yaml)).toMatchObject({
    sources: [{ name: "shop", tables: [{ name: "orders" }] }],
    models: [{ name: "shop" }],
  });
  // dbt.edit goes on from the file as it is, and doesn't take it for one made since.
  const kept = { name: "shop", definition, version: 1, by: "omar@acme.com", at: "" };
  const { yamlBase } = await editableDraftFiles(repo, kept);
  expect(yamlBase).toBe(hashOf(await readFile(join(repo, file), "utf8")));
});
