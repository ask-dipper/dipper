import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { matching } from "../test/matching.ts";
import { authorIn } from "../test/metric-repo.ts";
import { clientRepo } from "./client-repo.ts";

const fake = fakeCube();

const SQL = "{{ config(materialized='view') }}\nselect 1 as id\n";
const YAML = `models:
  - name: fct_sales
    description: Sales.
    config: { tags: [daily] }
    columns:
      - { name: id, description: The id., data_type: integer, config: { meta: { pii: false } } }
`;

async function publishing(sql: string, yaml: string): Promise<Context> {
  const repoDir = await clientRepo(true);
  const folder = join(repoDir, "transform/models/marts");
  await mkdir(folder, { recursive: true });
  await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\nprofile: dipper\n");
  await writeFile(join(folder, "fct_sales.sql"), sql);
  await writeFile(join(folder, "fct_sales.yml"), yaml);
  return authorIn(fake, "omar@acme.com", repoDir);
}

const edit = async (context: Context, edits: object) =>
  runCommand("dbt.edit", { model: "fct_sales", ...edits }, context);

const refused = (keys: string) => ({
  ok: false,
  error: { code: "invalid_input", message: matching(new RegExp(`sets config ${keys}\\.`, "u")) },
});

it("refuses a model's new grants, database, or catalog, in its SQL and its YAML", async () => {
  const context = await publishing(SQL, YAML);
  const inSql = (config: string) => ({ sql: [{ old: "materialized='view'", new: config }] });
  const inYaml = (config: string) => ({ yaml: [{ old: "tags: [daily]", new: config }] });
  const grants = "grants={'select': ['public']}, database='other'";
  expect(await edit(context, inSql(grants))).toMatchObject(refused("grants, database"));
  expect(await edit(context, inSql("catalog='other'"))).toMatchObject(refused("catalog"));
  expect(
    await edit(context, inYaml("+grants: { select: [everyone] }, database: other")),
  ).toMatchObject(refused("grants, database"));
  const draft = {
    model: "fct_new",
    description: "New.",
    sql: `{{ config(${grants}) }}\nselect 1 as id`,
    columns: [{ name: "id", description: "The id.", type: "integer", pii: false }],
  };
  expect(await runCommand("dbt.draft", draft, context)).toMatchObject(refused("grants, database"));
  // The same words outside config set nothing.
  expect(await edit(context, inYaml("meta: { database: orders, catalog: x }"))).toMatchObject({
    ok: true,
  });
});

it("still edits a published model that grants already, but not its grant", async () => {
  const sql = SQL.replace("materialized='view'", "grants={'select': ['analyst']}");
  const yaml = YAML.replace("tags: [daily]", "database: sales");
  const context = await publishing(sql, yaml);
  const words = { yaml: [{ old: "Sales.", new: "Paid sales." }] };
  const wider = { sql: [{ old: "'analyst'", new: "'analyst', 'public'" }] };
  expect(await edit(context, wider)).toMatchObject(refused("grants"));
  expect(
    await edit(context, { ...words, sql: [{ old: "1 as id", new: "2 as id" }] }),
  ).toMatchObject({ ok: true });
});
